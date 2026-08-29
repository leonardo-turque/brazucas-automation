# Brazuca's Barber Shop — WhatsApp automation

Production receptionist + inbox + scheduling for the Venice, Los Angeles shop.

The dashboard is the **shop operating system**. Model keys, Redis, and RabbitMQ stay in `.env` / Compose — never in the owner UI.

## Stack

- Next.js dashboard (cream / graphite / gold)
- Fastify API + worker
- PostgreSQL, Redis, RabbitMQ
- Evolution Go (preferred) or mock WhatsApp

## Quick start (development)

```bash
cp .env.example .env
```

Set `SESSION_SECRET`. Then:

```bash
docker compose up -d postgres redis rabbitmq
npm install
npm run db:migrate
npm run db:seed
npm run dev:api
npm run dev:web
```

`WORKER_MODE=embedded` (default) means `dev:api` also runs queue consumers. For a split process: `WORKER_MODE=external` plus `npm run dev:worker`.

Open http://localhost:3000 — `admin@brazucas.local` / `change-me-now`.

Postgres is on **localhost:5433**, Redis **6380**, RabbitMQ **5673** (management **127.0.0.1:15673**).

## Tests

```bash
npm test
npm run test:integration
npm run typecheck
npm run build
```

## Production

```bash
docker compose build
docker compose up -d postgres redis rabbitmq api worker web
docker compose --profile whatsapp up -d evolution
```

## Docs

- `docs/dashboard-v2.md` / `docs/dashboard-v2-audit.md`
- `docs/architecture.md` `docs/queues.md` `docs/redis.md`
- `docs/database.md` `docs/whatsapp.md` `docs/ai.md` `docs/scheduling.md` `docs/deployment.md`
