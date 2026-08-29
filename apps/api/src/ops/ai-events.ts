import { aiEvents } from "../db/schema.js";
import { getDb } from "../db/client.js";
import { emitRealtime } from "../http/realtime.js";

export async function recordAiEvent(opts: {
  type: string;
  conversationId?: string | null;
  customerId?: string | null;
  appointmentId?: string | null;
  payload?: Record<string, unknown>;
}) {
  const [row] = await getDb()
    .insert(aiEvents)
    .values({
      type: opts.type,
      conversationId: opts.conversationId ?? null,
      customerId: opts.customerId ?? null,
      appointmentId: opts.appointmentId ?? null,
      payload: opts.payload ?? {},
    })
    .returning();
  emitRealtime("ai.event", { type: opts.type, conversationId: opts.conversationId });
  return row;
}
