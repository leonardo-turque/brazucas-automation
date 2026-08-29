import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema.js";
import { loadConfig } from "../config.js";

let sql: ReturnType<typeof postgres> | null = null;
let db: ReturnType<typeof drizzle<typeof schema>> | null = null;

export function getSql() {
  if (!sql) {
    const cfg = loadConfig();
    sql = postgres(cfg.DATABASE_URL, {
      max: cfg.DATABASE_MAX_CONNECTIONS,
      idle_timeout: 20,
      connect_timeout: 15,
      prepare: true,
    });
  }
  return sql;
}

export function getDb() {
  if (!db) {
    db = drizzle(getSql(), { schema });
  }
  return db;
}

export async function closeDb() {
  if (sql) {
    await sql.end({ timeout: 5 });
    sql = null;
    db = null;
  }
}

export type Db = ReturnType<typeof getDb>;
