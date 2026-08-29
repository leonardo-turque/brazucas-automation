import { describe, expect, it } from "vitest";
import { withConversationLock, getRedis } from "./redis.js";

describe("redis conversation lock", () => {
  it("serializes the same conversation and allows different ones in parallel", async () => {
    const redis = await getRedis();
    await redis.del("conversation:a:processing");
    await redis.del("conversation:b:processing");
    const order: string[] = [];
    const a = withConversationLock("lock-a", async () => {
      order.push("a-start");
      await new Promise((r) => setTimeout(r, 80));
      order.push("a-end");
    });
    const a2 = withConversationLock("lock-a", async () => {
      order.push("a2");
    });
    const b = withConversationLock("lock-b", async () => {
      order.push("b");
    });
    await Promise.all([a, a2, b]);
    expect(order.indexOf("a-start")).toBeLessThan(order.indexOf("a2"));
    expect(order).toContain("b");
  });
});
