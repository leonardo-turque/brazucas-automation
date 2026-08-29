import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import { getSql, closeDb } from "./client.js";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../../drizzle");

export async function migrate() {
  loadConfig();
  const sql = getSql();
  await sql`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    const applied = await sql<{ id: string }[]>`SELECT id FROM schema_migrations WHERE id = ${file}`;
    if (applied.length) continue;
    const body = readFileSync(join(dir, file), "utf8");
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`INSERT INTO schema_migrations (id) VALUES (${file})`;
    });
    console.log(`applied ${file}`);
  }
}

const isMain = process.argv[1]?.includes("migrate");
if (isMain) {
  migrate()
    .then(async () => {
      await closeDb();
      console.log("migrations complete");
    })
    .catch(async (err) => {
      console.error(err);
      await closeDb();
      process.exit(1);
    });
}
