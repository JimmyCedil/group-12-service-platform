import { sql, type Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE "user"
    ADD COLUMN first_name text NOT NULL DEFAULT '',
    ADD COLUMN last_name text NOT NULL DEFAULT '',
    ADD COLUMN phone text NOT NULL DEFAULT ''
  `.execute(db);

  await sql`
    UPDATE "user" u
    SET first_name = t.first_name,
        last_name = t.last_name,
        phone = t.phone
    FROM technician t
    WHERE t.user_id = u.user_id
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE "user"
    DROP COLUMN IF EXISTS first_name,
    DROP COLUMN IF EXISTS last_name,
    DROP COLUMN IF EXISTS phone
  `.execute(db);
}
