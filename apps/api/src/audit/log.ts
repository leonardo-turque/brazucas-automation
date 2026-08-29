import { getDb } from "../db/client.js";
import { auditLogs, systemEvents } from "../db/schema.js";
import { log, type LogFields } from "../lib/logger.js";

export async function audit(input: {
  actorUserId?: string | null;
  actorLabel?: string;
  action: string;
  entityType: string;
  entityId?: string;
  before?: unknown;
  after?: unknown;
  ip?: string;
}) {
  const db = getDb();
  await db.insert(auditLogs).values({
    actorUserId: input.actorUserId ?? null,
    actorLabel: input.actorLabel ?? null,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? null,
    before: input.before as never,
    after: input.after as never,
    ip: input.ip ?? null,
  });
}

export async function recordEvent(input: {
  level?: "debug" | "info" | "warn" | "error";
  type: string;
  message: string;
  conversationId?: string;
  customerId?: string;
  appointmentId?: string;
  providerMessageId?: string;
  requestId?: string;
  details?: unknown;
}) {
  const fields: LogFields = {
    conversationId: input.conversationId,
    customerId: input.customerId,
    appointmentId: input.appointmentId,
    providerMessageId: input.providerMessageId,
    requestId: input.requestId,
  };
  if (input.level === "error") log.error(input.message, { ...fields, type: input.type });
  else if (input.level === "warn") log.warn(input.message, { ...fields, type: input.type });
  else log.info(input.message, { ...fields, type: input.type });
  try {
    const db = getDb();
    await db.insert(systemEvents).values({
      level: input.level ?? "info",
      type: input.type,
      message: input.message,
      conversationId: input.conversationId ?? null,
      customerId: input.customerId ?? null,
      appointmentId: input.appointmentId ?? null,
      providerMessageId: input.providerMessageId ?? null,
      requestId: input.requestId ?? null,
      details: input.details as never,
    });
  } catch {
    // never fail the request because logging failed
  }
}
