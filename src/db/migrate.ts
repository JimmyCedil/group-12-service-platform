import "dotenv/config";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Migrator, type Kysely, type MigrationProvider } from "kysely";
import { createDatabase } from "./index.js";
import * as initialSchema from "./migrations/001_initial_schema.js";
import type { Database } from "./types.js";

import * as sessions from "./migrations/002_sessions.js";

import * as jobInstructions from "./migrations/003_job_instructions.js";
import * as administratorRole from "./migrations/005_administrator_role.js";

import * as workspaces from "./migrations/004_workspaces.js";
import * as userProfile from "./migrations/006_user_profile.js";

const migrationProvider: MigrationProvider = {
  getMigrations: async () => ({
    "001_initial_schema": initialSchema,
    "002_sessions": sessions,
    "003_job_instructions": jobInstructions,
    "004_workspaces": workspaces,
    "005_administrator_role": administratorRole,
    "006_user_profile": userProfile,
  }),
};

export async function migrateDatabase(
  db: Kysely<Database>,
  migrationTableSchema?: string,
): Promise<void> {
  const migrator = new Migrator({
    db,
    provider: migrationProvider,
    ...(migrationTableSchema ? { migrationTableSchema } : {}),
  });

  const { error, results } = await migrator.migrateToLatest();

  if (error) {
    throw error;
  }

  for (const result of results ?? []) {
    console.log(`${result.migrationName}: ${result.status}`);
  }
}

export async function migrateToLatest(): Promise<void> {
  const db = createDatabase();

  try {
    await migrateDatabase(db);
  } finally {
    await db.destroy();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  migrateToLatest().catch((error: unknown) => {
    console.error("Database migration failed:", error);
    process.exitCode = 1;
  });
}
