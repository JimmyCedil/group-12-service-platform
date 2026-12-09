import { Router } from "express";
import type { Kysely } from "kysely";
import type { Database } from "../db/types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

type CustomerValues = {
  first_name: string;
  last_name: string;
  email: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  zip_code: string;
};

const customerColumns = [
  "customer_id", "first_name", "last_name", "email", "phone",
  "street", "city", "state", "zip_code",
] as const;

function parseCustomerId(raw: string): number | null {
  if (!/^[1-9]\d*$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) ? id : null;
}

function validateCustomerPayload(
  body: unknown,
): { ok: true; values: CustomerValues } | { ok: false; error: string } {
  if (!isRecord(body)) {
    return { ok: false, error: "Request body must be a JSON object" };
  }

  if (
    !isNonEmptyString(body.first_name) ||
    !isNonEmptyString(body.last_name) ||
    !isNonEmptyString(body.email) ||
    !isNonEmptyString(body.phone) ||
    !isNonEmptyString(body.street) ||
    !isNonEmptyString(body.city) ||
    !isNonEmptyString(body.state) ||
    !isNonEmptyString(body.zip_code)
  ) {
    return {
      ok: false,
      error:
        "first_name, last_name, email, phone, street, city, state, and zip_code must be non-empty strings",
    };
  }

  const email = body.email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: "email must be a valid email address" };
  }

  return {
    ok: true,
    values: {
      first_name: body.first_name.trim(),
      last_name: body.last_name.trim(),
      email,
      phone: body.phone.trim(),
      street: body.street.trim(),
      city: body.city.trim(),
      state: body.state.trim(),
      zip_code: body.zip_code.trim(),
    },
  };
}

export function createPersistentCustomersRouter(
  db: Kysely<Database>,
): Router {
  const router = Router();

  // GET /customers - Retrieve all customers
  router.get("/", async (_req, res) => {
    const customers = await db
      .selectFrom("customer")
      .where("workspace_id", "=", res.locals.user.workspace_id)
      .select(customerColumns)
      .orderBy("customer_id")
      .execute();

    return res.status(200).json(customers);
  });

  // GET: Retrieve one customer by ID
  router.get("/:id", async (req, res) => {
    const customerId = parseCustomerId(req.params.id);

    if (!customerId) {
      return res.status(400).json({
        error: "Customer ID must be a positive integer",
      });
    }

    const customer = await db
      .selectFrom("customer")
      .where("workspace_id", "=", res.locals.user.workspace_id)
      .select(customerColumns)
      .where("customer_id", "=", customerId)
      .executeTakeFirst();

    if (!customer) {
      return res.status(404).json({
        error: "Customer not found",
      });
    }

    return res.status(200).json(customer);
  });
  // POST: Create a new customer
  router.post("/", async (req, res) => {
    const parsed = validateCustomerPayload(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }

    const customer = await db
      .insertInto("customer")
      .values({ ...parsed.values, workspace_id: res.locals.user.workspace_id })
      .returning(customerColumns)
      .executeTakeFirstOrThrow();

    return res.status(201).json(customer);
  });

  // PUT: Update an existing customer in place so linked jobs are preserved
  router.put("/:id", async (req, res) => {
    const customerId = parseCustomerId(req.params.id);
    if (!customerId) {
      return res.status(400).json({
        error: "Customer ID must be a positive integer",
      });
    }

    const parsed = validateCustomerPayload(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }

    const updated = await db
      .updateTable("customer")
      .where("workspace_id", "=", res.locals.user.workspace_id)
      .set(parsed.values)
      .where("customer_id", "=", customerId)
      .returning(customerColumns)
      .executeTakeFirst();

    if (!updated) {
      return res.status(404).json({ error: "Customer not found" });
    }

    return res.status(200).json(updated);
  });

  return router;
}