import { Router } from "express";
import type { Kysely } from "kysely";
import type { Database } from "../db/types.js";
import { ownerOnly, type Identity } from "../auth/index.js";

function parseScheduledAt(value: unknown): Date | null {
  const match =
    typeof value === "string" &&
    /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,3})?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(
      value,
    );
  const scheduledAt = new Date(typeof value === "string" ? value : "invalid");
  if (!match || !Number.isFinite(scheduledAt.getTime())) return null;
  const calendar = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  if (
    calendar.getUTCFullYear() !== Number(match[1]) ||
    calendar.getUTCMonth() !== Number(match[2]) - 1 ||
    calendar.getUTCDate() !== Number(match[3])
  )
    return null;
  return scheduledAt;
}

type ParsedJobPayload = {
  customer_id: number;
  service_id: number;
  title: string;
  description: string;
  service_street: string;
  service_city: string;
  service_state: string;
  service_zip_code: string;
  scheduled_at: Date | null;
  instructions: string;
};

function parseJobPayload(
  rawBody: unknown,
): { ok: true; values: ParsedJobPayload } | { ok: false; error: string } {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return { ok: false, error: "Request body must be a JSON object" };
  }
  const body = rawBody as Record<string, unknown>;
  const customer = body.customer_id ?? body.customer_ID;
  const service = body.service_id ?? body.service_ID;
  if (
    typeof customer !== "number" ||
    !Number.isSafeInteger(customer) ||
    customer <= 0 ||
    typeof service !== "number" ||
    !Number.isSafeInteger(service) ||
    service <= 0 ||
    typeof body.title !== "string" ||
    !body.title.trim() ||
    typeof body.description !== "string" ||
    !body.description.trim()
  ) {
    return {
      ok: false,
      error: "Valid customer_id, service_id, title and description are required",
    };
  }
  const address = {
    service_street: body.service_street ?? body.service_Street ?? "",
    service_city: body.service_city ?? body.service_City ?? "",
    service_state: body.service_state ?? body.service_State ?? "",
    service_zip_code: body.service_zip_code ?? body.service_Zip_Code ?? "",
  };
  if (Object.values(address).some((value) => typeof value !== "string")) {
    return { ok: false, error: "Address fields must be strings" };
  }
  if (Object.values(address).some((value) => !(value as string).trim())) {
    return { ok: false, error: "A complete service address is required" };
  }
  // Require an explicit offset when scheduled so browser and server time zones cannot shift a job.
  const hasSchedule =
    body.scheduled_at !== undefined &&
    body.scheduled_at !== null &&
    body.scheduled_at !== "";
  const scheduledAt = hasSchedule ? parseScheduledAt(body.scheduled_at) : null;
  if (hasSchedule && !scheduledAt) {
    return {
      ok: false,
      error: "A valid date and time with a time zone are required",
    };
  }
  if (body.instructions !== undefined && typeof body.instructions !== "string") {
    return { ok: false, error: "Instructions must be text" };
  }

  return {
    ok: true,
    values: {
      customer_id: customer,
      service_id: service,
      title: body.title.trim(),
      description: body.description.trim(),
      service_street: (address.service_street as string).trim(),
      service_city: (address.service_city as string).trim(),
      service_state: (address.service_state as string).trim(),
      service_zip_code: (address.service_zip_code as string).trim(),
      scheduled_at: scheduledAt,
      instructions: (body.instructions ?? "").trim(),
    },
  };
}

export function createAuthorizedJobsRouter(db: Kysely<Database>): Router {
  const router = Router();
  const visibleJobs = (user: Identity) => {
    let query = db.selectFrom("job").selectAll("job").where("job.workspace_id", "=", user.workspace_id);
    if (user.role === "technician")
      query = query.where(
        "job.job_id",
        "in",
        db
          .selectFrom("job_assignment")
          .innerJoin(
            "technician",
            "technician.technician_id",
            "job_assignment.technician_id",
          )
          .select("job_assignment.job_id")
          .where("technician.user_id", "=", user.user_id)
          .where("technician.is_active", "=", true),
      );
    return query;
  };
  router.param("id", (req, res, next, value: string) => {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
      res.status(400).json({ error: "Invalid job ID" });
      return;
    }
    next();
  });
  router.get("/", async (req, res) => {
    let query = visibleJobs(res.locals.user);
    const statusParam = req.query.status;
    if (
      typeof statusParam === "string" &&
      ["requested", "scheduled", "in_progress", "completed"].includes(statusParam)
    ) {
      query = query.where(
        "job.status",
        "=",
        statusParam as "requested" | "scheduled" | "in_progress" | "completed",
      );
    }
    res.json(
      await query
        .orderBy("job.job_id", "desc")
        .execute(),
    );
  });
  router.get("/:id", async (req, res) => {
    const job = await visibleJobs(res.locals.user)
      .where("job.job_id", "=", Number(req.params.id))
      .executeTakeFirst();
    if (!job) return res.status(404).json({ error: "Job not found" });
    return res.json(job);
  });
  async function validateReferences(
    workspaceId: number,
    customerId: number,
    serviceId: number,
    existingServiceId?: number,
  ): Promise<boolean> {
    const foundCustomer = await db
      .selectFrom("customer")
      .where("workspace_id", "=", workspaceId)
      .select("customer_id")
      .where("customer_id", "=", customerId)
      .executeTakeFirst();
    const foundService = await db
      .selectFrom("service")
      .where("workspace_id", "=", workspaceId)
      .select("service_id")
      .where("service_id", "=", serviceId)
      .where((eb) =>
        existingServiceId !== undefined
          ? eb.or([
              eb("is_active", "=", true),
              eb("service_id", "=", existingServiceId),
            ])
          : eb("is_active", "=", true),
      )
      .executeTakeFirst();
    return Boolean(foundCustomer && foundService);
  }

  // Owners create jobs; initial status is scheduled if a time is provided, otherwise requested (unscheduled).
  router.post("/", ownerOnly, async (req, res) => {
    const parsed = parseJobPayload(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }
    const { values } = parsed;
    if (!(await validateReferences(res.locals.user.workspace_id, values.customer_id, values.service_id))) {
      return res
        .status(400)
        .json({ error: "Choose an existing customer and active service" });
    }
    const job = await db
      .insertInto("job")
      .values({
        ...values,
        workspace_id: res.locals.user.workspace_id,
        status: values.scheduled_at ? "scheduled" : "requested",
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return res.status(201).json(job);
  });

  // Owners can edit full job details without altering active/completed progress or assignments.
  router.put("/:id", ownerOnly, async (req, res) => {
    const jobId = Number(req.params.id);
    const existing = await db
      .selectFrom("job")
      .select(["job_id", "service_id", "status"])
      .where("job_id", "=", jobId)
      .where("workspace_id", "=", res.locals.user.workspace_id)
      .executeTakeFirst();
    if (!existing) {
      return res.status(404).json({ error: "Job not found" });
    }
    const parsed = parseJobPayload(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }
    const { values } = parsed;
    if (
      !(await validateReferences(
        res.locals.user.workspace_id,
        values.customer_id,
        values.service_id,
        existing.service_id,
      ))
    ) {
      return res
        .status(400)
        .json({ error: "Choose an existing customer and active service" });
    }
    let nextStatus = existing.status;
    if (existing.status === "requested" && values.scheduled_at !== null) {
      nextStatus = "scheduled";
    } else if (existing.status === "scheduled" && values.scheduled_at === null) {
      nextStatus = "requested";
    }
    const updated = await db
      .updateTable("job")
      .set({ ...values, status: nextStatus })
      .where("job_id", "=", jobId)
      .where("workspace_id", "=", res.locals.user.workspace_id)
      .returningAll()
      .executeTakeFirst();
    if (!updated) {
      return res.status(404).json({ error: "Job not found" });
    }
    return res.json(updated);
  });

  // Owners can delete a job unless an invoice is attached.
  router.delete("/:id", ownerOnly, async (req, res) => {
    const jobId = Number(req.params.id);
    const existing = await visibleJobs(res.locals.user)
      .where("job.job_id", "=", jobId)
      .executeTakeFirst();
    if (!existing) return res.status(404).json({ error: "Job not found" });
    const invoice = await db
      .selectFrom("invoice")
      .select("invoice_id")
      .where("job_id", "=", jobId)
      .executeTakeFirst();
    if (invoice) {
      return res.status(409).json({
        error: "Cannot delete a job that already has an invoice",
      });
    }
    const deleted = await db
      .deleteFrom("job")
      .where("job_id", "=", jobId)
      .where("workspace_id", "=", res.locals.user.workspace_id)
      .returning("job_id")
      .executeTakeFirst();
    if (!deleted) {
      return res.status(404).json({ error: "Job not found" });
    }
    return res.status(204).end();
  });
  router.patch("/:id", async (req, res) => {
    const body = req.body;
    if (
      body &&
      typeof body === "object" &&
      !Array.isArray(body) &&
      Object.keys(body).length === 1 &&
      Object.hasOwn(body, "scheduled_at")
    ) {
      if (res.locals.user.role !== "owner")
        return res.status(403).json({ error: "Only owners may reschedule jobs" });
      const clearingSchedule = body.scheduled_at === null || body.scheduled_at === "";
      const scheduledAt = clearingSchedule ? null : parseScheduledAt(body.scheduled_at);
      if (!clearingSchedule && !scheduledAt)
        return res.status(400).json({
          error: "A valid date and time with a time zone are required",
        });
      const existing = await visibleJobs(res.locals.user)
        .where("job.job_id", "=", Number(req.params.id))
        .executeTakeFirst();
      if (!existing) return res.status(404).json({ error: "Job not found" });
      let nextStatus = existing.status;
      if (existing.status === "requested" && scheduledAt !== null) {
        nextStatus = "scheduled";
      } else if (existing.status === "scheduled" && scheduledAt === null) {
        nextStatus = "requested";
      }
      const job = await db
        .updateTable("job")
        .set({ scheduled_at: scheduledAt, status: nextStatus })
        .where(
          "job_id",
          "in",
          visibleJobs(res.locals.user)
            .clearSelect()
            .select("job.job_id")
            .where("job.job_id", "=", Number(req.params.id)),
        )
        .returningAll()
        .executeTakeFirst();
      if (!job) return res.status(404).json({ error: "Job not found" });
      return res.json(job);
    }
    // Employees can update progress only, never assignment, customer or role fields.
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !Object.hasOwn(body, "status") ||
      !["requested", "scheduled", "in_progress", "completed"].includes(
        body.status,
      )
    )
      return res.status(400).json({ error: "Send only a valid status" });
    if (
      res.locals.user.role === "technician" &&
      !["in_progress", "completed"].includes(body.status)
    ) {
      return res
        .status(403)
        .json({ error: "Employees may only start or complete assigned jobs" });
    }

    const existingJob = await visibleJobs(res.locals.user)
      .where("job.job_id", "=", Number(req.params.id))
      .executeTakeFirst();

    if (!existingJob) {
      return res.status(404).json({ error: "Job not found" });
    }
    const job = await db
      .updateTable("job")
      .set({
        status: body.status,
        completed_at: body.status === "completed" ? new Date() : null,
      })
      .where(
        "job_id",
        "in",
        visibleJobs(res.locals.user)
          .clearSelect()
          .select("job.job_id")
          .where("job.job_id", "=", Number(req.params.id)),
      )
      .returningAll()
      .executeTakeFirst();
    if (!job) return res.status(404).json({ error: "Job not found" });
    return res.json(job);
  });
  router.get("/:id/assignments", ownerOnly, async (req, res) => {
    const job = await visibleJobs(res.locals.user)
      .where("job.job_id", "=", Number(req.params.id))
      .executeTakeFirst();
    if (!job) return res.status(404).json({ error: "Job not found" });
    return res.json(
      await db
        .selectFrom("job_assignment")
        .selectAll()
        .where("job_id", "=", Number(req.params.id))
        .where("workspace_id", "=", res.locals.user.workspace_id)
        .execute(),
    );
  });
  router.put("/:id/assignments", ownerOnly, async (req, res) => {
    const ids: unknown = req.body?.technician_ids;
    if (
      !Array.isArray(ids) ||
      ids.some((id) => !Number.isSafeInteger(id) || id <= 0) ||
      new Set(ids).size !== ids.length
    )
      return res
        .status(400)
        .json({
          error: "technician_ids must contain unique positive integers",
        });
    const result = await db.transaction().execute(async (trx) => {
      const job = await trx
        .selectFrom("job")
        .select("job_id")
        .where("job_id", "=", Number(req.params.id))
        .where("workspace_id", "=", res.locals.user.workspace_id)
        .forUpdate()
        .executeTakeFirst();
      if (!job) return 404;
      if (ids.length) {
        const active = await trx
          .selectFrom("technician")
          .select("technician_id")
          .where("workspace_id", "=", res.locals.user.workspace_id)
          .where("technician_id", "in", ids as number[])
          .where("is_active", "=", true)
          .execute();
        if (active.length !== ids.length) return 400;
      }
      await trx
        .deleteFrom("job_assignment")
        .where("job_id", "=", job.job_id)
        .execute();
      if (ids.length)
        await trx
          .insertInto("job_assignment")
          .values(
            (ids as number[]).map((technician_id) => ({
              job_id: job.job_id,
              workspace_id: res.locals.user.workspace_id,
              technician_id,
            })),
          )
          .execute();
      return 204;
    });
    if (result !== 204)
      return res
        .status(result)
        .json({
          error: result === 404 ? "Job not found" : "Choose active technicians",
        });
    return res.status(204).end();
  });
  return router;
}
