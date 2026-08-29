import { describe, expect, it } from "vitest";
import { claimJob, releaseJob } from "./publish.js";
import { QUEUES } from "./payloads.js";

const run = Boolean(process.env.DATABASE_URL);

describe.skipIf(!run)("job idempotency", () => {
  it("claims a key only once", async () => {
    const { loadConfig } = await import("../config.js");
    const { migrate } = await import("../db/migrate.js");
    loadConfig();
    await migrate();
    const key = `test-out-${Date.now()}`;
    expect(await claimJob(key, QUEUES.outbound)).toBe(true);
    expect(await claimJob(key, QUEUES.outbound)).toBe(false);
    await releaseJob(key);
    expect(await claimJob(key, QUEUES.outbound)).toBe(true);
  });

  it("skips enqueue after the job was already processed", async () => {
    const { enqueueJob } = await import("./publish.js");
    const key = `test-skip-${Date.now()}`;
    expect(await claimJob(key, QUEUES.outbound)).toBe(true);
    const result = await enqueueJob({ queue: QUEUES.outbound, payload: { n: 1 }, idempotencyKey: key });
    expect(result.skipped).toBe(true);
  });
});
