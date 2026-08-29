import amqplib, { type Channel, type ChannelModel } from "amqplib";
import { loadConfig } from "../config.js";
import { log } from "../lib/logger.js";
import { QUEUES, type QueueName } from "./payloads.js";

export type JobEnvelope = {
  queue: QueueName;
  payload: unknown;
  attempt: number;
  jobId: string;
  correlationId: string;
  idempotencyKey?: string;
};

export type JobHandler = (job: JobEnvelope) => Promise<void>;

export interface Broker {
  publish(queue: QueueName, payload: unknown, opts?: { delayMs?: number; idempotencyKey?: string; correlationId?: string; jobId?: string }): Promise<void>;
  consume(queue: QueueName, handler: JobHandler): Promise<void>;
  close(): Promise<void>;
}

const ALL_QUEUES = Object.values(QUEUES);

function backoffMs(attempt: number) {
  return Math.min(60_000, 500 * 2 ** Math.max(0, attempt - 1));
}

class MemoryBroker implements Broker {
  private handlers = new Map<QueueName, JobHandler[]>();
  private pending = new Map<QueueName, JobEnvelope[]>();
  private closed = false;

  async publish(queue: QueueName, payload: unknown, opts?: { delayMs?: number; idempotencyKey?: string; correlationId?: string; jobId?: string }) {
    const job: JobEnvelope = {
      queue,
      payload,
      attempt: 1,
      jobId: opts?.jobId ?? crypto.randomUUID(),
      correlationId: opts?.correlationId ?? crypto.randomUUID(),
      idempotencyKey: opts?.idempotencyKey,
    };
    const delay = opts?.delayMs ?? 0;
    setTimeout(() => {
      if (this.closed) return;
      void this.dispatch(job);
    }, delay).unref?.();
  }

  private async dispatch(job: JobEnvelope) {
    const handlers = this.handlers.get(job.queue) ?? [];
    if (!handlers.length) {
      const list = this.pending.get(job.queue) ?? [];
      list.push(job);
      this.pending.set(job.queue, list);
      return;
    }
    for (const handler of handlers) {
      try {
        await handler(job);
      } catch (err) {
        const cfg = loadConfig();
        if (job.attempt >= cfg.QUEUE_MAX_RETRIES) {
          log.error("job_dead_lettered", {
            queue: job.queue,
            jobId: job.jobId,
            error: err instanceof Error ? err.message : String(err),
          });
          continue;
        }
        const next = { ...job, attempt: job.attempt + 1 };
        setTimeout(() => void this.dispatch(next), backoffMs(job.attempt)).unref?.();
      }
    }
  }

  async consume(queue: QueueName, handler: JobHandler) {
    const list = this.handlers.get(queue) ?? [];
    list.push(handler);
    this.handlers.set(queue, list);
    const queued = this.pending.get(queue) ?? [];
    this.pending.set(queue, []);
    for (const job of queued) void this.dispatch(job);
  }

  async close() {
    this.closed = true;
    this.handlers.clear();
    this.pending.clear();
  }
}

class RabbitBroker implements Broker {
  private conn: ChannelModel | null = null;
  private pub: Channel | null = null;
  private consumers: Channel[] = [];

  constructor(private url: string) {}

  private async connect() {
    if (this.conn && this.pub) return;
    this.conn = await amqplib.connect(this.url);
    this.conn.on("error", (err) => log.error("rabbit_connection_error", { error: err.message }));
    this.pub = await this.conn.createChannel();
    await this.assertTopology(this.pub);
  }

  private async assertTopology(ch: Channel) {
    await ch.assertExchange("brazucas.jobs", "direct", { durable: true });
    await ch.assertExchange("brazucas.dlx", "direct", { durable: true });
    for (const q of ALL_QUEUES) {
      await ch.assertQueue(q, {
        durable: true,
        arguments: { "x-dead-letter-exchange": "brazucas.dlx", "x-dead-letter-routing-key": `${q}.dlq` },
      });
      await ch.bindQueue(q, "brazucas.jobs", q);
      await ch.assertQueue(`${q}.dlq`, { durable: true });
      await ch.bindQueue(`${q}.dlq`, "brazucas.dlx", `${q}.dlq`);
    }
  }

  async ready() {
    await this.connect();
  }

  async publish(queue: QueueName, payload: unknown, opts?: { delayMs?: number; idempotencyKey?: string; correlationId?: string; jobId?: string }) {
    await this.connect();
    const send = () => {
      const body = Buffer.from(JSON.stringify(payload));
      this.pub!.publish("brazucas.jobs", queue, body, {
        persistent: true,
        contentType: "application/json",
        messageId: opts?.jobId ?? crypto.randomUUID(),
        correlationId: opts?.correlationId,
        headers: { "x-attempt": 1, "x-idempotency-key": opts?.idempotencyKey ?? "" },
      });
    };
    if (opts?.delayMs && opts.delayMs > 0) {
      setTimeout(send, opts.delayMs).unref?.();
      return;
    }
    send();
  }

  async consume(queue: QueueName, handler: JobHandler) {
    await this.connect();
    const ch = await this.conn!.createChannel();
    await this.assertTopology(ch);
    await ch.prefetch(loadConfig().QUEUE_PREFETCH);
    this.consumers.push(ch);
    const cfg = loadConfig();
    await ch.consume(
      queue,
      (msg) => {
        if (!msg) return;
        void (async () => {
          const attempt = Number(msg.properties.headers?.["x-attempt"] ?? 1);
          const job: JobEnvelope = {
            queue,
            payload: JSON.parse(msg.content.toString()) as unknown,
            attempt,
            jobId: String(msg.properties.messageId ?? crypto.randomUUID()),
            correlationId: String(msg.properties.correlationId ?? ""),
            idempotencyKey: String(msg.properties.headers?.["x-idempotency-key"] ?? "") || undefined,
          };
          try {
            await handler(job);
            ch.ack(msg);
          } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            if (attempt >= cfg.QUEUE_MAX_RETRIES) {
              log.error("job_dead_lettered", { queue, jobId: job.jobId, error, attempt });
              ch.nack(msg, false, false);
              return;
            }
            const delay = backoffMs(attempt);
            log.warn("job_retry", { queue, jobId: job.jobId, attempt: attempt + 1, delay, error });
            setTimeout(() => {
              ch.publish("brazucas.jobs", queue, msg.content, {
                persistent: true,
                contentType: "application/json",
                messageId: job.jobId,
                correlationId: job.correlationId,
                headers: { "x-attempt": attempt + 1, "x-idempotency-key": job.idempotencyKey ?? "" },
              });
              ch.ack(msg);
            }, delay).unref?.();
          }
        })();
      },
      { noAck: false },
    );
  }

  async close() {
    for (const ch of this.consumers) await ch.close().catch(() => undefined);
    await this.pub?.close().catch(() => undefined);
    await this.conn?.close().catch(() => undefined);
    this.conn = null;
    this.pub = null;
    this.consumers = [];
  }
}

let broker: Broker | null = null;

export function useQueueDriver(): "rabbitmq" | "memory" {
  const cfg = loadConfig();
  if (cfg.QUEUE_DRIVER === "memory") return "memory";
  if (cfg.QUEUE_DRIVER === "rabbitmq") return "rabbitmq";
  return cfg.RABBITMQ_URL ? "rabbitmq" : "memory";
}

export async function getBroker(): Promise<Broker> {
  if (broker) return broker;
  const driver = useQueueDriver();
  if (driver === "rabbitmq") {
    try {
      const rabbit = new RabbitBroker(loadConfig().RABBITMQ_URL);
      await rabbit.ready();
      broker = rabbit;
      log.info("rabbitmq_connected");
      return broker;
    } catch (err) {
      log.error("rabbitmq_connect_failed", { error: err instanceof Error ? err.message : String(err) });
      broker = new MemoryBroker();
      log.warn("queue_memory_fallback");
      return broker;
    }
  }
  broker = new MemoryBroker();
  log.info("queue_memory_broker");
  return broker;
}

export async function closeBroker() {
  await broker?.close();
  broker = null;
}

export { backoffMs };
