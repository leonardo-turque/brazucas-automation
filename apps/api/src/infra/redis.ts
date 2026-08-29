import { createClient, type RedisClientType } from "redis";
import { log } from "../lib/logger.js";

export type RedisLike = {
  incr(key: string): Promise<number>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, opts?: { px?: number; nx?: boolean }): Promise<boolean>;
  del(key: string): Promise<void>;
  rPush(key: string, value: string): Promise<void>;
  lRange(key: string, start: number, stop: number): Promise<string[]>;
  expire(key: string, seconds: number): Promise<void>;
  pTTL(key: string): Promise<number>;
};

class MemoryRedis implements RedisLike {
  private kv = new Map<string, { value: string; expiresAt?: number }>();
  private lists = new Map<string, string[]>();

  private alive(key: string) {
    const row = this.kv.get(key);
    if (!row) return null;
    if (row.expiresAt && row.expiresAt < Date.now()) {
      this.kv.delete(key);
      return null;
    }
    return row;
  }

  async incr(key: string) {
    const cur = Number(this.alive(key)?.value ?? "0") + 1;
    const prev = this.kv.get(key);
    this.kv.set(key, { value: String(cur), expiresAt: prev?.expiresAt });
    return cur;
  }

  async get(key: string) {
    return this.alive(key)?.value ?? null;
  }

  async set(key: string, value: string, opts?: { px?: number; nx?: boolean }) {
    if (opts?.nx && this.alive(key)) return false;
    this.kv.set(key, { value, expiresAt: opts?.px ? Date.now() + opts.px : undefined });
    return true;
  }

  async del(key: string) {
    this.kv.delete(key);
    this.lists.delete(key);
  }

  async rPush(key: string, value: string) {
    const list = this.lists.get(key) ?? [];
    list.push(value);
    this.lists.set(key, list);
  }

  async lRange(key: string, start: number, stop: number) {
    const list = this.lists.get(key) ?? [];
    const end = stop < 0 ? list.length : stop + 1;
    return list.slice(start, end);
  }

  async expire(key: string, seconds: number) {
    const row = this.kv.get(key);
    if (row) row.expiresAt = Date.now() + seconds * 1000;
    const list = this.lists.get(key);
    if (list) {
      setTimeout(() => this.lists.delete(key), seconds * 1000).unref?.();
    }
  }

  async pTTL(key: string) {
    const row = this.alive(key);
    if (!row) return -2;
    if (!row.expiresAt) return -1;
    return Math.max(0, row.expiresAt - Date.now());
  }
}

class NodeRedis implements RedisLike {
  constructor(private client: RedisClientType) {}

  async incr(key: string) {
    return this.client.incr(key);
  }
  async get(key: string) {
    return this.client.get(key);
  }
  async set(key: string, value: string, opts?: { px?: number; nx?: boolean }) {
    const args: Record<string, number | boolean> = {};
    if (opts?.px) args.PX = opts.px;
    if (opts?.nx) args.NX = true;
    const res = Object.keys(args).length ? await this.client.set(key, value, args) : await this.client.set(key, value);
    return res === "OK";
  }
  async del(key: string) {
    await this.client.del(key);
  }
  async rPush(key: string, value: string) {
    await this.client.rPush(key, value);
  }
  async lRange(key: string, start: number, stop: number) {
    return this.client.lRange(key, start, stop);
  }
  async expire(key: string, seconds: number) {
    await this.client.expire(key, seconds);
  }
  async pTTL(key: string) {
    return this.client.pTTL(key);
  }
}

let cached: RedisLike | null = null;
let native: RedisClientType | null = null;

export async function getRedis(): Promise<RedisLike> {
  if (cached) return cached;
  const url = process.env.REDIS_URL || "";
  if (!url) {
    cached = new MemoryRedis();
    log.warn("redis_memory_fallback", { reason: "REDIS_URL empty" });
    return cached;
  }
  try {
    native = createClient({ url });
    native.on("error", (err) => log.error("redis_error", { error: err.message }));
    await native.connect();
    cached = new NodeRedis(native);
    log.info("redis_connected");
    return cached;
  } catch (err) {
    log.error("redis_connect_failed", { error: err instanceof Error ? err.message : String(err) });
    cached = new MemoryRedis();
    return cached;
  }
}

export async function closeRedis() {
  if (native) {
    await native.quit().catch(() => undefined);
    native = null;
  }
  cached = null;
}

export async function withConversationLock<T>(conversationId: string, fn: () => Promise<T>): Promise<T> {
  const redis = await getRedis();
  const key = `conversation:${conversationId}:processing`;
  const token = crypto.randomUUID();
  const ok = await redis.set(key, token, { px: 90_000, nx: true });
  if (!ok) {
    const started = Date.now();
    while (Date.now() - started < 80_000) {
      await new Promise((r) => setTimeout(r, 80));
      if (await redis.set(key, token, { px: 90_000, nx: true })) break;
    }
    const held = await redis.get(key);
    if (held !== token) throw new Error("conversation_lock_timeout");
  }
  try {
    return await fn();
  } finally {
    const held = await redis.get(key);
    if (held === token) await redis.del(key);
  }
}
