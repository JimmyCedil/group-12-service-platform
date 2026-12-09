import { Router } from "express";
import type { Kysely } from "kysely";
import type { Database } from "../db/types.js";
import { hashPassword, verifyPassword } from "../auth/passwords.js";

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

async function fetchAccountProfile(
  db: Kysely<Database>,
  userId: number,
  workspaceId: number,
) {
  const row = await db
    .selectFrom("user")
    .innerJoin("workspace", "workspace.workspace_id", "user.workspace_id")
    .leftJoin("technician", (join) =>
      join
        .onRef("technician.user_id", "=", "user.user_id")
        .onRef("technician.workspace_id", "=", "user.workspace_id"),
    )
    .select([
      "user.user_id",
      "user.email",
      "user.role",
      "user.first_name",
      "user.last_name",
      "user.phone",
      "user.created_at",
      "workspace.name as company_name",
      "technician.first_name as tech_first_name",
      "technician.last_name as tech_last_name",
      "technician.phone as tech_phone",
    ])
    .where("user.user_id", "=", userId)
    .where("user.workspace_id", "=", workspaceId)
    .executeTakeFirst();

  if (!row) return null;

  return {
    user_id: row.user_id,
    email: row.email,
    role: row.role,
    first_name: row.first_name || row.tech_first_name || "",
    last_name: row.last_name || row.tech_last_name || "",
    phone: row.phone || row.tech_phone || "",
    company_name: row.company_name,
    created_at: row.created_at,
  };
}

export function createAccountRouter(db: Kysely<Database>): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    const profile = await fetchAccountProfile(
      db,
      res.locals.user.user_id,
      res.locals.user.workspace_id,
    );
    if (!profile) {
      return res.status(404).json({ error: "Account not found" });
    }
    return res.json(profile);
  });

  router.patch("/", async (req, res) => {
    if (!isRecord(req.body)) {
      return res.status(400).json({ error: "Request body must be a JSON object" });
    }

    const { first_name, last_name, phone, email, current_password } = req.body;
    const hasFirstName = Object.hasOwn(req.body, "first_name");
    const hasLastName = Object.hasOwn(req.body, "last_name");
    const hasPhone = Object.hasOwn(req.body, "phone");
    const hasEmail = Object.hasOwn(req.body, "email");

    if (!hasFirstName && !hasLastName && !hasPhone && !hasEmail) {
      return res.status(400).json({ error: "Provide at least one field to update" });
    }

    const userUpdates: {
      first_name?: string;
      last_name?: string;
      phone?: string;
      email?: string;
    } = {};

    if (hasFirstName) {
      if (typeof first_name !== "string" || first_name.trim().length > 200) {
        return res.status(400).json({ error: "First name must be 200 characters or fewer" });
      }
      userUpdates.first_name = first_name.trim();
    }

    if (hasLastName) {
      if (typeof last_name !== "string" || last_name.trim().length > 200) {
        return res.status(400).json({ error: "Last name must be 200 characters or fewer" });
      }
      userUpdates.last_name = last_name.trim();
    }

    if (hasPhone) {
      if (typeof phone !== "string" || phone.trim().length > 30) {
        return res.status(400).json({ error: "Phone number must be 30 characters or fewer" });
      }
      userUpdates.phone = phone.trim();
    }

    if (res.locals.user.role === "technician") {
      if (
        (userUpdates.first_name !== undefined && !userUpdates.first_name) ||
        (userUpdates.last_name !== undefined && !userUpdates.last_name) ||
        (userUpdates.phone !== undefined && !userUpdates.phone)
      ) {
        return res.status(400).json({
          error: "Employees must provide a valid first name, last name, and phone number",
        });
      }
    }

    const existingUser = await db
      .selectFrom("user")
      .select(["user_id", "email", "password_hash"])
      .where("user_id", "=", res.locals.user.user_id)
      .where("workspace_id", "=", res.locals.user.workspace_id)
      .executeTakeFirst();

    if (!existingUser) {
      return res.status(404).json({ error: "Account not found" });
    }

    if (hasEmail) {
      if (!validEmail(email)) {
        return res.status(400).json({ error: "Provide a valid email address" });
      }
      const normalizedEmail = email.trim().toLowerCase();
      if (normalizedEmail !== existingUser.email) {
        if (
          typeof current_password !== "string" ||
          !current_password ||
          current_password.length > 1024
        ) {
          return res.status(400).json({
            error: "Current password is required to change your email address",
          });
        }
        const passwordValid = await verifyPassword(
          current_password,
          existingUser.password_hash,
        );
        if (!passwordValid) {
          return res.status(401).json({ error: "Current password is incorrect" });
        }
        userUpdates.email = normalizedEmail;
      }
    }

    if (Object.keys(userUpdates).length > 0) {
      try {
        await db.transaction().execute(async (trx) => {
          await trx
            .updateTable("user")
            .set(userUpdates)
            .where("user_id", "=", res.locals.user.user_id)
            .where("workspace_id", "=", res.locals.user.workspace_id)
            .execute();

          if (res.locals.user.role === "technician") {
            const techUpdates: {
              first_name?: string;
              last_name?: string;
              phone?: string;
            } = {};
            if (userUpdates.first_name !== undefined) {
              techUpdates.first_name = userUpdates.first_name;
            }
            if (userUpdates.last_name !== undefined) {
              techUpdates.last_name = userUpdates.last_name;
            }
            if (userUpdates.phone !== undefined) {
              techUpdates.phone = userUpdates.phone;
            }
            if (Object.keys(techUpdates).length > 0) {
              await trx
                .updateTable("technician")
                .set(techUpdates)
                .where("user_id", "=", res.locals.user.user_id)
                .where("workspace_id", "=", res.locals.user.workspace_id)
                .execute();
            }
          }
        });
      } catch (error) {
        if (isUniqueViolation(error)) {
          return res.status(409).json({
            error: "An account with that email already exists",
          });
        }
        throw error;
      }
    }

    const updated = await fetchAccountProfile(
      db,
      res.locals.user.user_id,
      res.locals.user.workspace_id,
    );
    return res.json(updated);
  });

  router.patch("/password", async (req, res) => {
    if (!isRecord(req.body)) {
      return res.status(400).json({ error: "Request body must be a JSON object" });
    }

    const { current_password, new_password } = req.body;
    if (
      typeof current_password !== "string" ||
      !current_password ||
      current_password.length > 1024
    ) {
      return res.status(400).json({ error: "Current password is required" });
    }
    if (!validPassword(new_password)) {
      return res.status(400).json({
        error: "New password must be at least 12 characters",
      });
    }

    const user = await db
      .selectFrom("user")
      .select(["user_id", "password_hash"])
      .where("user_id", "=", res.locals.user.user_id)
      .where("workspace_id", "=", res.locals.user.workspace_id)
      .executeTakeFirst();

    if (!user) {
      return res.status(404).json({ error: "Account not found" });
    }

    const valid = await verifyPassword(current_password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: "Current password is incorrect" });
    }

    const password_hash = await hashPassword(new_password);
    const currentTokenHash = res.locals.sessionTokenHash;

    await db.transaction().execute(async (trx) => {
      await trx
        .updateTable("user")
        .set({ password_hash })
        .where("user_id", "=", user.user_id)
        .execute();

      let revokeQuery = trx
        .deleteFrom("session")
        .where("user_id", "=", user.user_id);
      if (currentTokenHash) {
        revokeQuery = revokeQuery.where("token_hash", "!=", currentTokenHash);
      }
      await revokeQuery.execute();
    });

    return res.json({ ok: true, message: "Password updated successfully" });
  });

  return router;
}
