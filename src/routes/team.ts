import { Router } from "express";
import type { Kysely } from "kysely";
import type { Database } from "../db/types.js";
import { hashPassword } from "../auth/passwords.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validEmail(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
  );
}

function validPassword(value: unknown): value is string {
  return typeof value === "string" && value.length >= 12 && value.length <= 1024;
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

function parseId(value: string): number | undefined {
  if (!/^[1-9]\d*$/.test(value)) return undefined;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : undefined;
}

export function createEmployeeRouter(db: Kysely<Database>): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    const employees = await db
      .selectFrom("technician")
      .innerJoin("user", "user.user_id", "technician.user_id")
      .where("technician.workspace_id", "=", res.locals.user.workspace_id)
      .select([
        "technician.technician_id",
        "technician.user_id",
        "technician.first_name",
        "technician.last_name",
        "technician.phone",
        "technician.is_active",
        "user.email",
      ])
      .orderBy("technician.last_name")
      .orderBy("technician.first_name")
      .execute();
    res.set("Cache-Control", "no-store").json(employees);
  });

  router.post("/", async (req, res) => {
    if (!isRecord(req.body)) {
      return res.status(400).json({ error: "Request body must be a JSON object" });
    }
    const { first_name, last_name, email, phone, password } = req.body;
    if (
      typeof first_name !== "string" ||
      !first_name.trim() ||
      first_name.length > 200 ||
      typeof last_name !== "string" ||
      !last_name.trim() ||
      last_name.length > 200 ||
      typeof phone !== "string" ||
      !phone.trim() ||
      phone.length > 30 ||
      !validEmail(email) ||
      !validPassword(password)
    ) {
      return res.status(400).json({
        error:
          "Provide valid first and last names, phone, email, and a password of at least 12 characters",
      });
    }

    try {
      const password_hash = await hashPassword(password);
      const employee = await db.transaction().execute(async (trx) => {
        const user = await trx
          .insertInto("user")
          .values({
            workspace_id: res.locals.user.workspace_id,
            email: email.trim().toLowerCase(),
            password_hash,
            role: "technician",
            first_name: first_name.trim(),
            last_name: last_name.trim(),
            phone: phone.trim(),
          })
          .returning("user_id")
          .executeTakeFirstOrThrow();
        return trx
          .insertInto("technician")
          .values({
            workspace_id: res.locals.user.workspace_id,
            user_id: user.user_id,
            first_name: first_name.trim(),
            last_name: last_name.trim(),
            phone: phone.trim(),
          })
          .returningAll()
          .executeTakeFirstOrThrow();
      });
      return res.status(201).json({
        ...employee,
        email: email.trim().toLowerCase(),
      });
    } catch (error) {
      if (isUniqueViolation(error))
        return res.status(409).json({ error: "An account with that email already exists" });
      throw error;
    }
  });

  router.delete("/:id", async (req, res) => {
    const technicianId = parseId(req.params.id);
    if (!technicianId)
      return res.status(400).json({ error: "Invalid employee ID" });

    const employee = await db
      .selectFrom("technician")
      .select("user_id")
      .where("technician_id", "=", technicianId)
      .where("workspace_id", "=", res.locals.user.workspace_id)
      .executeTakeFirst();
    if (!employee) return res.status(404).json({ error: "Employee not found" });

    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable("technician")
        .set({ is_active: false })
        .where("technician_id", "=", technicianId)
        .where("workspace_id", "=", res.locals.user.workspace_id)
        .execute();
      await trx
        .deleteFrom("session")
        .where("user_id", "=", employee.user_id)
        .execute();
    });
    return res.status(204).end();
  });

  return router;
}

export function createAdministratorRouter(db: Kysely<Database>): Router {
  const router = Router();
  router.post("/", async (req, res) => {
    if (!isRecord(req.body)) {
      return res.status(400).json({ error: "Request body must be a JSON object" });
    }
    const { email, password } = req.body;
    if (!validEmail(email) || !validPassword(password)) {
      return res.status(400).json({
        error: "Provide a valid email and a password of at least 12 characters",
      });
    }

    try {
      const user = await db
        .insertInto("user")
        .values({
          workspace_id: res.locals.user.workspace_id,
          email: email.trim().toLowerCase(),
          password_hash: await hashPassword(password),
          role: "administrator",
        })
        .returning(["user_id", "email", "role"])
        .executeTakeFirstOrThrow();
      return res.status(201).json(user);
    } catch (error) {
      if (isUniqueViolation(error))
        return res.status(409).json({ error: "An account with that email already exists" });
      throw error;
    }
  });

  return router;
}
