import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("user")
    .dropConstraint("user_role_check")
    .execute();
  await db.schema
    .alterTable("user")
    .addCheckConstraint(
      "user_role_check",
      sql`role in ('owner', 'administrator', 'technician')`,
    )
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable("user")
    .dropConstraint("user_role_check")
    .execute();
  await db.schema
    .alterTable("user")
    .addCheckConstraint(
      "user_role_check",
      sql`role in ('owner', 'technician')`,
    )
    .execute();
}
