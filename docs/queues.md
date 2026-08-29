# Queues (RabbitMQ)

Durable job layer. PostgreSQL remains the database. Redis is not a queue.

## Driver

- `QUEUE_DRIVER=auto` — RabbitMQ when `RABBITMQ_URL` is set, otherwise in-process memory (dev/tests)
- `QUEUE_DRIVER=rabbitmq` | `memory`
- `WORKER_MODE=embedded` — API process also consumes (local `npm run dev:api`)
- `WORKER_MODE=external` — Compose API is HTTP-only; `worker` service consumes

## Topology

Exchange `brazucas.jobs` (direct, durable). Dead-letter exchange `brazucas.dlx`.

| Queue | Responsibility |
|---|---|
| `brazucas.whatsapp.inbound` | After a message is stored in Postgres |
| `brazucas.conversation.aggregate` | Debounce / fragment window |
| `brazucas.ai.process` | One conversational turn |
| `brazucas.whatsapp.outbound` | Send via Evolution/mock |
| `brazucas.appointments.reminders` | Reminder dispatch |
| `brazucas.appointments.followups` | Thank-you / review |
| `brazucas.notifications` | Reserved |

Each queue has `{name}.dlq`. Messages are persistent. Consumers ack on success.

## Retry

On handler throw: republish with `x-attempt` after exponential backoff (`500ms * 2^(n-1)`, cap 60s), up to `QUEUE_MAX_RETRIES` (default 8). Then nack to DLQ. Permanent failures stay diagnosable in RabbitMQ management (`127.0.0.1:15673` in Compose — not in the dashboard).

## Idempotency

`processed_jobs` unique keys, e.g. `inbound:{providerMessageId}`, `outbound:{messageId}`, `ai-enqueue:{conversationId}:{turn}`. Redelivery must not double-send.

`queue_outbox` records every publish. If RabbitMQ is down, the worker flushes the outbox every 2s.

## Inspect DLQ (operators)

```bash
# RabbitMQ management: http://127.0.0.1:15673  user/pass from compose
# Requeue from the management UI, or:
rabbitmqadmin get queue=brazucas.whatsapp.outbound.dlq ackmode=ack_requeue_true
```

Never expose this in the barber dashboard.
