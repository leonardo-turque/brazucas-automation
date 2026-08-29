import { eq } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { getDb } from "../db/client.js";
import { conversations } from "../db/schema.js";
import { log } from "../lib/logger.js";
import {
  bufferInboundFragment,
  deliverOutbound,
  latestConversationTurn,
  processConversation,
} from "../conversation/pipeline.js";
import { processDueJobs } from "../jobs/reminders.js";
import { flushOutbox, claimJob, releaseJob, enqueueJob } from "../queue/publish.js";
import { getBroker, type JobEnvelope } from "../queue/broker.js";
import {
  QUEUES,
  inboundJobSchema,
  aggregateJobSchema,
  aiJobSchema,
  outboundJobSchema,
  newJobIds,
} from "../queue/payloads.js";
import { withConversationLock } from "../infra/redis.js";

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function handleInbound(job: JobEnvelope) {
  const payload = inboundJobSchema.parse(job.payload);
  const [conv] = await getDb()
    .select({ turnVersion: conversations.turnVersion })
    .from(conversations)
    .where(eq(conversations.id, payload.conversationId))
    .limit(1);
  await bufferInboundFragment(payload.conversationId, payload.messageId, conv?.turnVersion ?? 0);
}

async function handleAggregate(job: JobEnvelope) {
  const payload = aggregateJobSchema.parse(job.payload);
  const debounce = loadConfig().MESSAGE_DEBOUNCE_MS;
  const remaining = payload.silentUntil - Date.now();
  if (remaining > 25) await sleep(Math.min(remaining, debounce + 50));

  const conv = await latestConversationTurn(payload.conversationId);
  if (!conv) return;
  if (payload.turnVersion > 0 && conv.turnVersion !== payload.turnVersion) return;

  const last = conv.lastInboundAt?.getTime() ?? 0;
  const waitMore = last + debounce - Date.now();
  if (waitMore > 25) {
    await sleep(Math.min(waitMore, debounce));
    const again = await latestConversationTurn(payload.conversationId);
    if (!again) return;
    if (payload.turnVersion > 0 && again.turnVersion !== payload.turnVersion) return;
  }

  const ids = newJobIds(job.correlationId);
  const turn = (await latestConversationTurn(payload.conversationId))?.turnVersion ?? payload.turnVersion;
  await enqueueJob({
    queue: QUEUES.ai,
    payload: { ...ids, conversationId: payload.conversationId, turnVersion: turn },
    idempotencyKey: `ai-enqueue:${payload.conversationId}:${turn}`,
    jobId: ids.jobId,
    correlationId: ids.correlationId,
  });
}

async function handleAi(job: JobEnvelope) {
  const payload = aiJobSchema.parse(job.payload);
  await processConversation(payload.conversationId);
}

async function handleOutbound(job: JobEnvelope) {
  const payload = outboundJobSchema.parse(job.payload);
  const key = `outbound:${payload.messageId}`;
  const claimed = await claimJob(key, QUEUES.outbound);
  if (!claimed) return;
  try {
    await withConversationLock(payload.conversationId, () => deliverOutbound(payload.messageId));
  } catch (err) {
    await releaseJob(key);
    throw err;
  }
}

export async function startWorkers() {
  const broker = await getBroker();
  await broker.consume(QUEUES.inbound, (job) => handleInbound(job));
  await broker.consume(QUEUES.aggregate, (job) => handleAggregate(job));
  await broker.consume(QUEUES.ai, (job) => handleAi(job));
  await broker.consume(QUEUES.outbound, (job) => handleOutbound(job));
  await broker.consume(QUEUES.reminders, async () => {
    await processDueJobs();
  });
  await broker.consume(QUEUES.followups, async () => {
    await processDueJobs();
  });

  const outboxTimer = setInterval(() => void flushOutbox().catch((err) => log.warn("outbox_flush_failed", { error: String(err) })), 2000);
  outboxTimer.unref?.();
  const reminderTimer = setInterval(() => {
    void processDueJobs().catch((err) => log.warn("reminder_poll_failed", { error: String(err) }));
  }, 30_000);
  reminderTimer.unref?.();

  log.info("workers_started", { driver: loadConfig().QUEUE_DRIVER });
  return () => {
    clearInterval(outboxTimer);
    clearInterval(reminderTimer);
  };
}
