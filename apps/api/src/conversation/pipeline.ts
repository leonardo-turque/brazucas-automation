import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getDb, getSql } from "../db/client.js";
import {
  aiSettings,
  conversations,
  customers,
  messageEvents,
  messages,
  processedProviderEvents,
  whatsappInstances,
} from "../db/schema.js";
import { fallbackText, maybeSummarize, runOrchestrator } from "../ai/orchestrator.js";
import { recordEvent } from "../audit/log.js";
import { detectLanguage } from "../lib/language.js";
import { log } from "../lib/logger.js";
import { emitRealtime } from "../http/realtime.js";
import { jidToPhone } from "../whatsapp/normalize.js";
import type { NormalizedInboundMessage, NormalizedStatusEvent, ConnectionSnapshot } from "../whatsapp/types.js";
import { getWhatsAppProvider } from "../whatsapp/provider.js";
import { loadConfig } from "../config.js";
import { getRedis, withConversationLock } from "../infra/redis.js";
import { enqueueJob } from "../queue/publish.js";
import { QUEUES, newJobIds } from "../queue/payloads.js";
import { recordAiEvent } from "../ops/ai-events.js";
import { notifyOwner } from "../ops/notifications.js";
import { publicWhatsAppState } from "../ops/whatsapp-errors.js";

export async function claimEvent(provider: string, eventId: string, eventType: string): Promise<boolean> {
  try {
    await getDb().insert(processedProviderEvents).values({ provider, eventId, eventType });
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("processed_provider_events") || msg.includes("unique") || msg.includes("duplicate") || (err as { code?: string }).code === "23505") {
      return false;
    }
    throw err;
  }
}

export async function applyConnection(conn: ConnectionSnapshot) {
  const db = getDb();
  const [row] = await db.select().from(whatsappInstances).limit(1);
  if (!row) return;
  const prev = row.status;
  await db
    .update(whatsappInstances)
    .set({
      status: conn.state,
      qrBase64: conn.qrBase64 ?? (conn.state === "CONNECTED" ? null : row.qrBase64),
      lastQrAt: conn.qrBase64 ? new Date() : row.lastQrAt,
      lastConnectedAt: conn.state === "CONNECTED" ? new Date() : row.lastConnectedAt,
      lastError: conn.error ?? null,
      phone: conn.phone ?? row.phone,
      updatedAt: new Date(),
    })
    .where(eq(whatsappInstances.id, row.id));
  const pub = publicWhatsAppState(conn.state);
  emitRealtime("whatsapp.status", { state: pub, phone: conn.phone ?? row.phone });
  if (prev === "CONNECTED" && pub !== "CONNECTED") {
    await notifyOwner({
      type: "whatsapp_disconnected",
      title: "WhatsApp disconnected",
      body: "The shop WhatsApp line is no longer connected. Open WhatsApp in the dashboard to reconnect.",
      entityType: "whatsapp",
    });
  }
}

export async function applyStatus(ev: NormalizedStatusEvent) {
  if (!ev.providerMessageId) return;
  const db = getDb();
  const [msg] = await db.select().from(messages).where(eq(messages.providerMessageId, ev.providerMessageId)).limit(1);
  if (!msg) return;
  await db.update(messages).set({ status: ev.status }).where(eq(messages.id, msg.id));
  await db.insert(messageEvents).values({
    messageId: msg.id,
    status: ev.status,
    occurredAt: ev.timestamp,
  });
  emitRealtime("message.status", { messageId: msg.id, status: ev.status, conversationId: msg.conversationId });
}

export async function ingestInbound(msg: NormalizedInboundMessage) {
  if (!msg.chatJid || msg.chatJid.includes("@g.us")) return;
  if (msg.fromMe) return;
  const db = getDb();
  const jid = msg.chatJid;
  const phone = jidToPhone(jid);

  const customer = await upsertCustomer(jid, phone, msg.senderName);
  let [conv] = await db.select().from(conversations).where(eq(conversations.customerId, customer.id)).limit(1);
  if (!conv) {
    const [created] = await db
      .insert(conversations)
      .values({ customerId: customer.id, state: "AI_ACTIVE" })
      .returning();
    conv = created;
  }

  const preview = (msg.text || msg.caption || `[${msg.type}]`).slice(0, 180);
  try {
    const [stored] = await db
      .insert(messages)
      .values({
        conversationId: conv.id,
        customerId: customer.id,
        providerMessageId: msg.providerMessageId,
        direction: "INBOUND",
        sender: msg.senderJid,
        recipient: "brazucas",
        messageType: msg.type,
        textContent: msg.text ?? msg.caption ?? null,
        mediaProviderId: msg.mediaId ?? null,
        mediaMimeType: msg.mimeType ?? null,
        mediaSizeBytes: msg.fileSize ?? null,
        mediaCaption: msg.caption ?? null,
        mediaFilename: msg.fileName ?? null,
        quotedProviderId: msg.quotedId ?? null,
        status: "DELIVERED",
        providerTimestamp: msg.timestamp,
      })
      .returning();

    const locale = detectLanguage(msg.text ?? msg.caption ?? "", (customer.preferredLanguage as "en" | "pt") || "en");
    const [updatedConv] = await db
      .update(conversations)
      .set({
        unreadCount: sql`${conversations.unreadCount} + 1`,
        lastMessageAt: msg.timestamp,
        lastMessagePreview: preview,
        lastInboundAt: msg.timestamp,
        language: locale,
        turnVersion: sql`${conversations.turnVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conv.id))
      .returning();

    await db
      .update(customers)
      .set({ lastContactAt: msg.timestamp, preferredLanguage: locale, displayName: msg.senderName ?? customer.displayName, updatedAt: new Date() })
      .where(eq(customers.id, customer.id));
    await db.update(whatsappInstances).set({ lastInboundAt: new Date(), updatedAt: new Date() });

    emitRealtime("message.new", {
      conversationId: conv.id,
      customerId: customer.id,
      message: stored,
    });

    const ids = newJobIds();
    await enqueueJob({
      queue: QUEUES.inbound,
      payload: {
        ...ids,
        conversationId: conv.id,
        customerId: customer.id,
        messageId: stored.id,
        providerMessageId: msg.providerMessageId ?? null,
      },
      idempotencyKey: `inbound:${msg.providerMessageId ?? stored.id}`,
      jobId: ids.jobId,
      correlationId: ids.correlationId,
    });

    if (updatedConv && locale !== conv.language) {
      await recordAiEvent({
        type: "language_detected",
        conversationId: conv.id,
        customerId: customer.id,
        payload: { language: locale },
      });
    }

    return stored;
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (text.includes("messages_provider_message_id") || text.includes("duplicate")) {
      log.info("duplicate_inbound_ignored", { providerMessageId: msg.providerMessageId });
      return;
    }
    throw err;
  }
}

async function upsertCustomer(jid: string, phone: string, name?: string) {
  const db = getDb();
  const [existing] = await db.select().from(customers).where(eq(customers.waJid, jid)).limit(1);
  if (existing) return existing;
  const [created] = await db
    .insert(customers)
    .values({
      waJid: jid,
      phone,
      displayName: name ?? null,
      preferredLanguage: "en",
    })
    .onConflictDoNothing({ target: customers.waJid })
    .returning();
  if (created) return created;
  const [again] = await db.select().from(customers).where(eq(customers.waJid, jid)).limit(1);
  return again!;
}

export async function bufferInboundFragment(conversationId: string, messageId: string, turnVersion: number) {
  const redis = await getRedis();
  const bufKey = `conversation:${conversationId}:fragments`;
  await redis.rPush(bufKey, messageId);
  await redis.expire(bufKey, 120);
  await redis.set(`conversation:${conversationId}:turn`, String(turnVersion), { px: 120_000 });
  const debounce = loadConfig().MESSAGE_DEBOUNCE_MS;
  const ids = newJobIds();
  await enqueueJob({
    queue: QUEUES.aggregate,
    payload: {
      ...ids,
      conversationId,
      turnVersion,
      silentUntil: Date.now() + debounce,
    },
    delayMs: debounce,
    jobId: ids.jobId,
    correlationId: ids.correlationId,
    idempotencyKey: `aggregate:${conversationId}:${turnVersion}`,
  });
}

export async function processConversation(conversationId: string) {
  const db = getDb();
  return withConversationLock(conversationId, async () => {
    const sqlc = getSql();
    await sqlc`SELECT pg_advisory_lock(hashtextextended(${`conv:${conversationId}`}, 0))`;
    try {
      const [conv] = await db.select().from(conversations).where(eq(conversations.id, conversationId)).limit(1);
      if (!conv) return { skipped: true as const, reason: "missing" };
      const turnAtStart = conv.turnVersion;

      const pending = await db
        .select()
        .from(messages)
        .where(and(eq(messages.conversationId, conversationId), eq(messages.direction, "INBOUND"), isNull(messages.processedAt)))
        .orderBy(messages.providerTimestamp);
      if (!pending.length) return { skipped: true as const, reason: "empty" };

      const combined = pending
        .map((m) => m.textContent || m.transcription || m.mediaCaption || "")
        .filter(Boolean)
        .join("\n");
      const locale = detectLanguage(combined, (conv.language as "en" | "pt") || "en");
      await db.update(conversations).set({ language: locale, updatedAt: new Date() }).where(eq(conversations.id, conversationId));

      if (/\b(book|appointment|horario|horário|cortar|haircut|fade|amanh[aã]|tomorrow|hoje|today)\b/i.test(combined)) {
        await recordAiEvent({
          type: "booking_intent_detected",
          conversationId,
          customerId: conv.customerId,
          payload: { excerpt: combined.slice(0, 180) },
        });
      }

      const [ai] = await db.select().from(aiSettings).limit(1);

      if (conv.state !== "AI_ACTIVE" || !ai?.enabled || !ai.repliesEnabled) {
        if (conv.state !== "AI_ACTIVE" && ai?.enabled) {
          const suggestion = await runOrchestrator({
            conversationId,
            customerId: conv.customerId,
            combinedCustomerText: combined,
            locale,
            suggestOnly: true,
          });
          if (suggestion.text) {
            await db.update(conversations).set({ suggestedReply: suggestion.text, updatedAt: new Date() }).where(eq(conversations.id, conversationId));
            emitRealtime("conversation.suggestion", { conversationId, text: suggestion.text });
          }
        }
        const ids = pending.map((m) => m.id);
        await db.update(messages).set({ processedAt: new Date() }).where(inArray(messages.id, ids));
        return { skipped: true as const, reason: "human" };
      }

      const result = await runOrchestrator({
        conversationId,
        customerId: conv.customerId,
        combinedCustomerText: combined,
        locale,
      });

      const [fresh] = await db.select().from(conversations).where(eq(conversations.id, conversationId)).limit(1);
      if (!fresh) return { skipped: true as const, reason: "missing" };

      if (fresh.turnVersion !== turnAtStart) {
        log.info("ai_turn_superseded", { conversationId, turnAtStart, current: fresh.turnVersion });
        return { skipped: true as const, reason: "stale_turn" };
      }

      if (fresh.state !== "AI_ACTIVE") {
        if (result.text) {
          await db.update(conversations).set({ suggestedReply: result.text, updatedAt: new Date() }).where(eq(conversations.id, conversationId));
        }
        const ids = pending.map((m) => m.id);
        await db.update(messages).set({ processedAt: new Date() }).where(inArray(messages.id, ids));
        return { skipped: true as const, reason: "handoff_during" };
      }

      const ids = pending.map((m) => m.id);
      await db.update(messages).set({ processedAt: new Date() }).where(inArray(messages.id, ids));

      if (result.failed && !result.text) {
        await sendOutbound({
          conversationId,
          customerId: conv.customerId,
          text: fallbackText(locale),
          aiGenerated: true,
          model: result.model,
          promptTokens: result.promptTokens,
          completionTokens: result.completionTokens,
          latencyMs: result.latencyMs,
        });
        await recordEvent({
          level: "error",
          type: "ai_fallback_sent",
          message: "AI failed; customer received a holding reply",
          conversationId,
          customerId: conv.customerId,
        });
        await recordAiEvent({ type: "ai_error", conversationId, customerId: conv.customerId, payload: { fallback: true } });
        await notifyOwner({
          type: "ai_could_not_answer",
          title: "Assistant needed help",
          body: "A customer message could not be answered automatically. Check Inbox.",
          entityType: "conversation",
          entityId: conversationId,
        });
        return { skipped: false as const };
      }

      if (result.text) {
        await sendOutbound({
          conversationId,
          customerId: conv.customerId,
          text: result.text,
          aiGenerated: true,
          model: result.model,
          promptTokens: result.promptTokens,
          completionTokens: result.completionTokens,
          latencyMs: result.latencyMs,
        });
      }
      await maybeSummarize(conversationId);
      return { skipped: false as const };
    } finally {
      await sqlc`SELECT pg_advisory_unlock(hashtextextended(${`conv:${conversationId}`}, 0))`;
    }
  });
}

export async function sendOutbound(opts: {
  conversationId: string;
  customerId: string;
  text: string;
  aiGenerated?: boolean;
  humanGenerated?: boolean;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs?: number;
}) {
  const stored = await createOutboundMessage(opts);
  const ids = newJobIds();
  await enqueueJob({
    queue: QUEUES.outbound,
    payload: {
      ...ids,
      messageId: stored.id,
      conversationId: opts.conversationId,
    },
    idempotencyKey: `outbound:${stored.id}`,
    jobId: ids.jobId,
    correlationId: ids.correlationId,
  });
  return stored;
}

export async function createOutboundMessage(opts: {
  conversationId: string;
  customerId: string;
  text: string;
  aiGenerated?: boolean;
  humanGenerated?: boolean;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs?: number;
}) {
  const db = getDb();
  const [customer] = await db.select().from(customers).where(eq(customers.id, opts.customerId)).limit(1);
  if (!customer) throw new Error("customer missing");
  const [stored] = await db
    .insert(messages)
    .values({
      conversationId: opts.conversationId,
      customerId: opts.customerId,
      direction: "OUTBOUND",
      sender: "brazucas",
      recipient: customer.waJid,
      messageType: "TEXT",
      textContent: opts.text,
      status: "PENDING",
      aiGenerated: Boolean(opts.aiGenerated),
      humanGenerated: Boolean(opts.humanGenerated),
      modelUsed: opts.model ?? null,
      promptTokens: opts.promptTokens ?? null,
      completionTokens: opts.completionTokens ?? null,
      latencyMs: opts.latencyMs ?? null,
      processedAt: new Date(),
      providerTimestamp: new Date(),
    })
    .returning();
  await db
    .update(conversations)
    .set({
      lastMessageAt: new Date(),
      lastMessagePreview: opts.text.slice(0, 180),
      lastOutboundAt: new Date(),
      suggestedReply: null,
      updatedAt: new Date(),
    })
    .where(eq(conversations.id, opts.conversationId));
  emitRealtime("message.new", {
    conversationId: opts.conversationId,
    customerId: opts.customerId,
    message: stored,
  });
  return stored;
}

export async function deliverOutbound(messageId: string) {
  const db = getDb();
  const [msg] = await db.select().from(messages).where(eq(messages.id, messageId)).limit(1);
  if (!msg) return { skipped: true as const, reason: "missing" };
  if (msg.status === "SENT" || msg.status === "DELIVERED" || msg.status === "READ") {
    return { skipped: true as const, reason: "already_sent" };
  }
  const [customer] = await db.select().from(customers).where(eq(customers.id, msg.customerId)).limit(1);
  if (!customer) return { skipped: true as const, reason: "customer_missing" };
  const provider = getWhatsAppProvider();
  try {
    const sent = await provider.sendText({ toJid: customer.waJid, text: msg.textContent ?? "" });
    await db
      .update(messages)
      .set({ status: "SENT", providerMessageId: sent.providerMessageId, error: null })
      .where(eq(messages.id, msg.id));
    await db.update(whatsappInstances).set({ lastOutboundAt: new Date(), updatedAt: new Date() });
    emitRealtime("message.status", { messageId: msg.id, status: "SENT", conversationId: msg.conversationId });
    return { skipped: false as const };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    await db.update(messages).set({ status: "FAILED", error }).where(eq(messages.id, msg.id));
    log.error("outbound_send_failed", { messageId, error });
    throw err;
  }
}

export function scheduleConversation(conversationId: string, _debounceMs?: number, _extraIds: string[] = []) {
  const ids = newJobIds();
  const debounce = loadConfig().MESSAGE_DEBOUNCE_MS;
  void enqueueJob({
    queue: QUEUES.aggregate,
    payload: { ...ids, conversationId, turnVersion: 0, silentUntil: Date.now() + debounce },
    delayMs: debounce,
    jobId: ids.jobId,
    correlationId: ids.correlationId,
  });
}

export function flushConversation(conversationId: string) {
  return processConversation(conversationId);
}

export async function latestConversationTurn(conversationId: string) {
  const [conv] = await getDb()
    .select({ turnVersion: conversations.turnVersion, lastInboundAt: conversations.lastInboundAt })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);
  return conv;
}

void desc;
