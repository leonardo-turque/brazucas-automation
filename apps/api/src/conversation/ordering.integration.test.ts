import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetConfig } from "../config.js";

process.env.QUEUE_DRIVER = "memory";
process.env.REDIS_URL = "";
process.env.MESSAGE_DEBOUNCE_MS = "400";
process.env.WORKER_MODE = "embedded";
process.env.MOCK_WHATSAPP_AUTO_CONNECT_MS = "0";
resetConfig();

const run = Boolean(process.env.DATABASE_URL);

describe.skipIf(!run)("conversation ordering", () => {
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

  it("lets two customers process in parallel and stores one outbound each", async () => {
    const { ingestInbound } = await import("../conversation/pipeline.js");
    const { getDb } = await import("../db/client.js");
    const { customers, messages } = await import("../db/schema.js");
    const { eq } = await import("drizzle-orm");
    const stamp = Date.now();
    const a = `ord-a-${stamp}@s.whatsapp.net`;
    const b = `ord-b-${stamp}@s.whatsapp.net`;
    await Promise.all([
      ingestInbound({
        eventId: `ord-a-${stamp}`,
        eventType: "TEST",
        instanceName: "brazucas",
        providerMessageId: `ord-a-msg-${stamp}`,
        fromMe: false,
        chatJid: a,
        senderJid: a,
        senderName: "Customer A",
        timestamp: new Date(),
        type: "TEXT",
        text: "Hello, hours today?",
        raw: {},
      }),
      ingestInbound({
        eventId: `ord-b-${stamp}`,
        eventType: "TEST",
        instanceName: "brazucas",
        providerMessageId: `ord-b-msg-${stamp}`,
        fromMe: false,
        chatJid: b,
        senderJid: b,
        senderName: "Customer B",
        timestamp: new Date(),
        type: "TEXT",
        text: "Oi, vocês abrem hoje?",
        raw: {},
      }),
    ]);
    await new Promise((r) => setTimeout(r, 1800));
    const db = getDb();
    const [ca] = await db.select().from(customers).where(eq(customers.waJid, a)).limit(1);
    const [cb] = await db.select().from(customers).where(eq(customers.waJid, b)).limit(1);
    expect(ca && cb).toBeTruthy();
    const outA = await db.select().from(messages).where(eq(messages.customerId, ca!.id));
    const outB = await db.select().from(messages).where(eq(messages.customerId, cb!.id));
    expect(outA.filter((m) => m.direction === "OUTBOUND").length).toBe(1);
    expect(outB.filter((m) => m.direction === "OUTBOUND").length).toBe(1);
  });
});
