# Architecture

Brazuca's automation is a small TypeScript monorepo:

- `apps/api` — Fastify backend (WhatsApp webhook, dashboard API, SSE). Optional embedded worker.
- `apps/web` — Next.js shop OS dashboard
- `packages/shared` — shared enums and navigation
- PostgreSQL — system of record
- Redis — fragment buffers, debounce, per-conversation locks
- RabbitMQ — durable inbound / aggregate / AI / outbound / reminder jobs
- Evolution Go (optional Compose profile) — WhatsApp gateway


```
WhatsApp
    │
Evolution API / Evo Go
    │  webhook
    ▼
Webhook receiver  ──►  idempotency (processed_provider_events)
    │
Persist message (PostgreSQL)
    │
RabbitMQ inbound  ──►  Redis fragment buffer + debounce
    │
RabbitMQ AI process (lock conversation:{id}:processing)
    │
AI orchestrator  ──►  server-side tools
    │
RabbitMQ outbound  ──►  Evolution / mock
    ▼
Customer WhatsApp + live dashboard (SSE)
```

## Domains

| Domain | Location |
|---|---|
| WhatsApp gateway | `apps/api/src/whatsapp` |
| Conversation engine | `apps/api/src/conversation` |
| AI orchestrator | `apps/api/src/ai` |
| Scheduling | `apps/api/src/scheduling` |
| Knowledge | `apps/api/src/knowledge` |
| Dashboard API | `apps/api/src/http/routes.ts` |
| Admin dashboard | `apps/web` |
| Reminders | `apps/api/src/jobs` |
| Audit | `apps/api/src/audit` |

## Technology choices

- **Fastify** over NestJS: lower RAM, enough structure.
- **Drizzle + postgres.js**: thin ORM, small connection pool (`DATABASE_MAX_CONNECTIONS`, default 10).
- **Next.js** dashboard with same-origin `/backend/*` rewrites so session cookies stay first-party.
- **SSE** instead of Socket.IO for inbox realtime.
- **scrypt** (Node crypto) for dashboard passwords — no native addon.
- **Luxon** for America/Los_Angeles date math. The model does not compute calendar dates alone.

## Evolution Go vs Evolution API

**Decision: prefer Evolution Go (`WHATSAPP_PROVIDER=evo-go`) in production.**

Reasons:

- Go runtime uses far less RAM/CPU idle than the NestJS Evolution API.
- REST is close enough to Evolution API that `EvolutionCompatibleProvider` talks to both.
- Official image `evoapicloud/evolution-go` is ~tens of MB.

Caveats documented in `docs/whatsapp.md`:

- Free community **license activation** on first boot (Manager UI).
- Watch PostgreSQL connections if many unpaired instances loop on QR.
- We store messages ourselves (`DATABASE_SAVE_MESSAGES=false`).
- Path fallbacks: Evo Go QR is `/instance/{name}/qrcode`; Evolution API uses `/instance/connect/{name}`.

Set `WHATSAPP_PROVIDER=evolution` if you must run the Node Evolution API instead.

Local development uses `WHATSAPP_PROVIDER=mock` so the rest of the platform runs without WhatsApp.
