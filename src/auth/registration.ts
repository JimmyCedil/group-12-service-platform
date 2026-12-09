import { createHash, randomBytes } from "node:crypto";
import type { RequestHandler, Router } from "express";
import type { Kysely } from "kysely";
import type { Database } from "../db/types.js";
import { hashPassword } from "./passwords.js";

const inviteHash = (token: string) => createHash("sha256").update(token).digest("hex");
const emailAddress = (value: unknown) =>
  typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
    ? value.trim().toLowerCase()
    : null;

function field(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.trim().length <= max
    ? value.trim()
    : null;
}

export function addRegistrationRoutes(
  router: Router,
  db: Kysely<Database>,
  signedIn: RequestHandler,
  ownerOnly: RequestHandler,
  throttle: RequestHandler,
): void {
  router.post("/register", throttle, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const email = emailAddress(req.body?.email);
    const password = req.body?.password;
    if (!email || typeof password !== "string" || password.length < 12 || password.length > 128) {
      return res.status(400).json({ error: "Enter a valid email and a password of 12 to 128 characters." });
    }
    const invitation = req.body?.invite_token;
    const name = field(req.body?.business_name, 120);
    const firstName = field(req.body?.first_name, 100);
    const lastName = field(req.body?.last_name, 100);
    const phone = field(req.body?.phone, 40);
    if (invitation !== undefined && (
      typeof invitation !== "string" || !/^[a-f0-9]{64}$/.test(invitation) ||
      !firstName || !lastName || !phone
    )) {
      return res.status(400).json({ error: "Enter your name, phone number, and a valid invitation." });
    }
    if (invitation === undefined && !name) {
      return res.status(400).json({ error: "Enter a business name of up to 120 characters." });
    }
    const workspaceName = name ?? "";
    const passwordHash = await hashPassword(password);
    const result = await db.transaction().execute(async (trx) => {
      if (typeof invitation === "string" && firstName && lastName && phone) {
        const invite = await trx.selectFrom("employee_invite")
          .selectAll()
          .where("token_hash", "=", inviteHash(invitation))
          .where("email", "=", email)
          .where("expires_at", ">", new Date())
          .forUpdate()
          .executeTakeFirst();
        if (!invite) return 400;
        const user = await trx.insertInto("user")
          .values({
            email,
            password_hash: passwordHash,
            role: "technician",
            workspace_id: invite.workspace_id,
            first_name: firstName,
            last_name: lastName,
            phone,
          })
          .onConflict((conflict) => conflict.column("email").doNothing())
          .returning("user_id")
          .executeTakeFirst();
        if (!user) return 409;
        await trx.insertInto("technician").values({
          user_id: user.user_id, workspace_id: invite.workspace_id,
          first_name: firstName, last_name: lastName, phone,
        }).execute();
        await trx.deleteFrom("employee_invite").where("token_hash", "=", invite.token_hash).execute();
        return 201;
      }
      const workspace = await trx.insertInto("workspace")
        .values({ name: workspaceName }).returning("workspace_id").executeTakeFirstOrThrow();
      const user = await trx.insertInto("user")
        .values({ email, password_hash: passwordHash, role: "owner", workspace_id: workspace.workspace_id })
        .onConflict((conflict) => conflict.column("email").doNothing())
        .returning("user_id")
        .executeTakeFirst();
      if (!user) {
        await trx.deleteFrom("workspace").where("workspace_id", "=", workspace.workspace_id).execute();
        return 409;
      }
      return 201;
    });
    if (result === 400) return res.status(400).json({ error: "This invitation is invalid, expired, or for another email." });
    if (result === 409) return res.status(409).json({ error: "An account already uses this email." });
    return res.status(201).json({ ok: true });
  });

  router.post("/invites", signedIn, ownerOnly, throttle, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const email = emailAddress(req.body?.email);
    if (!email) return res.status(400).json({ error: "Enter a valid employee email address." });
    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000);
    await db.insertInto("employee_invite").values({
      token_hash: inviteHash(token),
      workspace_id: res.locals.user.workspace_id,
      email,
      expires_at: expiresAt,
    }).execute();
    return res.status(201).json({ token, expires_at: expiresAt });
  });
}
