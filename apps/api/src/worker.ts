import { loadConfig } from "./config.js";
import { migrate } from "./db/migrate.js";
import { log } from "./lib/logger.js";
import { closeDb } from "./db/client.js";
import { closeRedis } from "./infra/redis.js";
import { closeBroker } from "./queue/broker.js";
import { startWorkers } from "./workers/start.js";

async function main() {
  loadConfig();
  await migrate();
  await startWorkers();
  log.info("worker_process_started");
}

main().catch(async (err) => {
  console.error(err);
  await closeBroker();
  await closeRedis();
  await closeDb();
  process.exit(1);
});
