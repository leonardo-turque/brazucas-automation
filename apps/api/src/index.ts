import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { seedProductionBaseline } from "./db/seed.js";
import { buildApp } from "./http/app.js";
import { log } from "./lib/logger.js";
import { getWhatsAppProvider } from "./whatsapp/provider.js";
import { closeDb } from "./db/client.js";
import { startWorkers } from "./workers/start.js";
import { closeBroker } from "./queue/broker.js";
import { closeRedis } from "./infra/redis.js";
import { applyConnection } from "./conversation/pipeline.js";
import { mockBus } from "./whatsapp/mock.js";

async function main() {
  const cfg = loadConfig();
  await migrate();
  await seedProductionBaseline();
  if (cfg.WORKER_MODE === "embedded") {
    await startWorkers();
  }
  const app = await buildApp();
  await app.listen({ port: cfg.API_PORT, host: "0.0.0.0" });
  log.info("api_started", { port: cfg.API_PORT, provider: cfg.WHATSAPP_PROVIDER, worker: cfg.WORKER_MODE });
  if (cfg.WHATSAPP_PROVIDER === "mock") {
    mockBus.on("connection", (snap) => {
      void applyConnection({
        eventId: `mock-conn-${Date.now()}`,
        instanceName: cfg.EVOLUTION_INSTANCE,
        state: snap.state,
        qrBase64: snap.qrBase64,
        phone: snap.phone,
        error: snap.lastError,
      });
    });
  }
  if (cfg.WHATSAPP_PROVIDER !== "mock") {
    try {
      await getWhatsAppProvider().ensureInstance(cfg.WEBHOOK_PUBLIC_URL);
    } catch (err) {
      log.warn("whatsapp_ensure_failed", { error: err instanceof Error ? err.message : String(err) });
    }
  }
}

main().catch(async (err) => {
  console.error(err);
  await closeBroker();
  await closeRedis();
  await closeDb();
  process.exit(1);
});
