import { isNull } from "drizzle-orm";
import { getDb, getSql } from "../db/client.js";
import { processedJobs, queueOutbox } from "../db/schema.js";
import { log } from "../lib/logger.js";
import { getBroker } from "./broker.js";
import type { QueueName } from "./payloads.js";
import { eq } from "drizzle-orm";

export async function enqueueJob(opts: {
  queue: QueueName;
  payload: unknown;
  idempotencyKey?: string;
  delayMs?: number;
  correlationId?: string;
  jobId?: string;
}) {
  const db = getDb();
  if (opts.idempotencyKey) {
    const [done] = await db.select().from(processedJobs).where(eq(processedJobs.idempotencyKey, opts.idempotencyKey)).limit(1);
    if (done) return { skipped: true as const, reason: "already_processed" };
  }

  await db.insert(queueOutbox).values({
    id: opts.jobId,
    queue: opts.queue,
    payload: opts.payload as never,
    idempotencyKey: opts.idempotencyKey,
    availableAt: new Date(Date.now() + (opts.delayMs ?? 0)),
  }).onConflictDoNothing();

  try {
    const broker = await getBroker();
    await broker.publish(opts.queue, opts.payload, {
      delayMs: opts.delayMs,
      idempotencyKey: opts.idempotencyKey,
      correlationId: opts.correlationId,
      jobId: opts.jobId,
    });
    if (opts.idempotencyKey) {
      await db
        .update(queueOutbox)
        .set({ publishedAt: new Date() })
        .where(eq(queueOutbox.idempotencyKey, opts.idempotencyKey));
    } else if (opts.jobId) {
      await db.update(queueOutbox).set({ publishedAt: new Date() }).where(eq(queueOutbox.id, opts.jobId));
    }
  } catch (err) {
    log.warn("queue_publish_deferred", {
      queue: opts.queue,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return { skipped: false as const };
}

export async function claimJob(idempotencyKey: string, queue: QueueName): Promise<boolean> {
  try {
    await getDb().insert(processedJobs).values({ idempotencyKey, queue });
    return true;
  } catch (err) {
    const code = (err as { code?: string }).code;
    const msg = err instanceof Error ? err.message : String(err);
    if (code === "23505" || msg.includes("processed_jobs") || msg.includes("duplicate") || msg.includes("unique")) {
      return false;
    }
    throw err;
  }
}

export async function flushOutbox() {
  const sql = getSql();
  const rows = await sql<{
    id: string;
    queue: string;
    payload: unknown;
    idempotency_key: string | null;
    attempts: number;
  }[]>`
    SELECT id, queue, payload, idempotency_key, attempts
    FROM queue_outbox
    WHERE published_at IS NULL AND available_at <= now()
    ORDER BY created_at
    LIMIT 50
  `;
  const db = getDb();
  for (const row of rows) {
    try {
      const broker = await getBroker();
      await broker.publish(row.queue as QueueName, row.payload, {
        idempotencyKey: row.idempotency_key ?? undefined,
        jobId: row.id,
        correlationId: row.id,
      });
      await db.update(queueOutbox).set({ publishedAt: new Date(), attempts: row.attempts + 1 }).where(eq(queueOutbox.id, row.id));
    } catch (err) {
      await db
        .update(queueOutbox)
        .set({
          attempts: row.attempts + 1,
          lastError: err instanceof Error ? err.message : String(err),
        })
        .where(eq(queueOutbox.id, row.id));
    }
  }
}

export async function releaseJob(idempotencyKey: string) {
  await getDb().delete(processedJobs).where(eq(processedJobs.idempotencyKey, idempotencyKey));
}

