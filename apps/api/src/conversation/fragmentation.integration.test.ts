import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetConfig } from "../config.js";

process.env.QUEUE_DRIVER = "memory";
process.env.REDIS_URL = "";
process.env.MESSAGE_DEBOUNCE_MS = "400";
process.env.WORKER_MODE = "embedded";
process.env.MOCK_WHATSAPP_AUTO_CONNECT_MS = "0";
resetConfig();

const run = Boolean(process.env.DATABASE_URL);

describe.skipIf(!run)("message fragmentation", () => {
  beforeAll(async () => {
    resetConfig();
    const { loadConfig } = await import("../config.js");
    loadConfig();
    const { migrate } = await import("../db/migrate.js");
    const { seedProductionBaseline } = await import("../db/seed.js");
    const { startWorkers } = await import("../workers/start.js");
    await migrate();
    await seedProductionBaseline();
    await startWorkers();
  });

  afterAll(async () => {
    const { closeBroker } = await import("../queue/broker.js");
    const { closeRedis } = await import("../infra/redis.js");
    const { closeDb } = await import("../db/client.js");
    await closeBroker();
    await closeRedis();
    await closeDb();
  });

  it("stores four raw messages and produces one AI turn", async () => {
    const { ingestInbound } = await import("../conversation/pipeline.js");
    const { getDb } = await import("../db/client.js");
    const { conversations, customers, messages } = await import("../db/schema.js");
    const { eq } = await import("drizzle-orm");
    const { getWhatsAppProvider } = await import("../whatsapp/provider.js");
    const jid = `frag-${Date.now()}@s.whatsapp.net`;
    const parts = ["Oi", "quero cortar o cabelo", "amanhã", "de tarde"];
    for (const [i, text] of parts.entries()) {
      await ingestInbound({
        eventId: `frag-${Date.now()}-${i}`,
        eventType: "TEST",
        instanceName: "brazucas",
        providerMessageId: `frag-msg-${Date.now()}-${i}-${Math.random()}`,
        fromMe: false,
        chatJid: jid,
        senderJid: jid,
        senderName: "Frag Test",
        timestamp: new Date(),
        type: "TEXT",
        text,
        raw: {},
      });
      await new Promise((r) => setTimeout(r, 80));
    }
    await new Promise((r) => setTimeout(r, 1800));
    const db = getDb();
    const [cust] = await db.select().from(customers).where(eq(customers.waJid, jid)).limit(1);
    expect(cust).toBeTruthy();
    const [conv] = await db.select().from(conversations).where(eq(conversations.customerId, cust!.id)).limit(1);
    const inbound = await db.select().from(messages).where(eq(messages.conversationId, conv!.id));
    const inCount = inbound.filter((m) => m.direction === "INBOUND").length;
    const outCount = inbound.filter((m) => m.direction === "OUTBOUND").length;
    expect(inCount).toBe(4);
    expect(outCount).toBe(1);
    const provider = getWhatsAppProvider();
    if ("getSent" in provider) {
      const sent = (provider as { getSent: () => Array<{ to: string }> }).getSent().filter((s) => s.to === jid);
      expect(sent.length).toBeLessThanOrEqual(1);
    }
  });
});
