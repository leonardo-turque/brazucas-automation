import { loadConfig } from "../config.js";
import { closeDb, getDb } from "./client.js";
import { seedProductionBaseline } from "./seed.js";
import { conversations, customers, messages } from "./schema.js";

/**
 * Fake development customers only. Never run against production with real clients.
 */
export async function seedDevCustomers() {
  const cfg = loadConfig();
  if (!cfg.SEED_FAKE_CUSTOMERS && cfg.NODE_ENV === "production") {
    throw new Error("Refusing to insert fake customers in production unless SEED_FAKE_CUSTOMERS=true");
  }
  await seedProductionBaseline();
  const db = getDb();

  const fake = [
    {
      waJid: "15555550100@s.whatsapp.net",
      phone: "+15555550100",
      displayName: "Alex Rivera",
      preferredName: "Alex",
      preferredLanguage: "en",
      notes: "DEV FAKE — returning fade client",
    },
    {
      waJid: "15555550101@s.whatsapp.net",
      phone: "+15555550101",
      displayName: "João Mendes",
      preferredName: "João",
      preferredLanguage: "pt",
      notes: "DEV FAKE — Portuguese speaker",
    },
    {
      waJid: "15555550102@s.whatsapp.net",
      phone: "+15555550102",
      displayName: "Sam Patel",
      preferredName: "Sam",
      preferredLanguage: "en",
      notes: "DEV FAKE — new customer",
    },
  ];

  for (const c of fake) {
    const [row] = await db
      .insert(customers)
      .values({ ...c, isSynthetic: true })
      .onConflictDoNothing({ target: customers.waJid })
      .returning();
    const customer =
      row ??
      (
        await db.select().from(customers)
      ).find((x) => x.waJid === c.waJid);
    if (!customer) continue;
    const [conv] = await db
      .insert(conversations)
      .values({
        customerId: customer.id,
        state: "AI_ACTIVE",
        language: c.preferredLanguage,
        lastMessagePreview: "DEV seed thread",
        lastMessageAt: new Date(),
      })
      .onConflictDoNothing()
      .returning();
    const conversation =
      conv ??
      (await db.select().from(conversations)).find((x) => x.customerId === customer.id);
    if (!conversation) continue;
    await db.insert(messages).values({
      conversationId: conversation.id,
      customerId: customer.id,
      providerMessageId: `dev-${c.phone}-hello`,
      direction: "INBOUND",
      sender: c.waJid,
      recipient: "brazucas",
      messageType: "TEXT",
      textContent: c.preferredLanguage === "pt" ? "Oi, tudo bem?" : "Hey, do you have anything tomorrow?",
      status: "DELIVERED",
      processedAt: new Date(),
    }).onConflictDoNothing();
  }
}

const isMain = process.argv[1]?.includes("seed-dev");
if (isMain) {
  seedDevCustomers()
    .then(async () => {
      await closeDb();
      console.log("dev seed complete (fake customers marked is_synthetic=true)");
    })
    .catch(async (err) => {
      console.error(err);
      await closeDb();
      process.exit(1);
    });
}
