# Dashboard V2 audit (pass 2)

Inspected 2026-08-28 against the live `brazucas-automation` tree. This document is the pre-change inventory. Implementation follows in the same pass — the audit is not the deliverable.

## Product verdict

The backend already contains a real shop operating core. The owner-facing product does not. Pass 1 shipped a working Fastify/Postgres/WhatsApp/AI/scheduling stack, then wrapped it in a dark “shop desk” that reads as a developer console: raw cards, technical fields, missing operational surfaces, and a WhatsApp page that cannot complete a credible connect flow.

## Current pages (`apps/web`)

| Route | File | What it does | V2 fate |
|---|---|---|---|
| `/login` | `app/login/page.tsx` | Cookie login | Keep flow; restyle |
| `/` | `app/page.tsx` | 11 metric cards + readiness checklist | Rebuild as morning OS |
| `/inbox` | `app/inbox/page.tsx` | Two-column list + thread | Rebuild as 3-pane CRM |
| `/appointments` | `app/appointments/page.tsx` | Date-range table | Rebuild with filters/actions |
| `/calendar` | `app/calendar/page.tsx` | Thin calendar | Rebuild day/week/month |
| `/customers` | `app/customers/page.tsx` | Search list | Rebuild CRM + profile route |
| `/services` | `app/services/page.tsx` | CRUD list | Rebuild owner catalog |
| `/team` | `app/team/page.tsx` | Barber CRUD | Rebuild hours/breaks/blocks |
| `/knowledge` | `app/knowledge/page.tsx` | Knowledge CRUD | Rebuild “teach the assistant” |
| `/analytics` | `app/analytics/page.tsx` | Sparse numbers | Rebuild real analytics |
| `/whatsapp` | `app/whatsapp/page.tsx` | Status + QR image | Rebuild connection OS |
| `/settings` | `app/settings/page.tsx` | Business fields | Rebuild business settings |
| `/ai` | `app/ai/page.tsx` | **Exposes base URL, env model, key-configured, model override, debounce ms** | **Remove from nav** |
| `/logs` | `app/logs/page.tsx` | **Raw system events + audit dump** | **Remove from nav** |

Shared nav (`packages/shared` `NAV_ITEMS`) includes AI Settings and System / Logs. Visual language is near-black panels, gold gradient text, generic cards. No command palette, no notifications, no global create, no customer profile route, no appointment drawer, no design system beyond `Btn`/`Card`/`Field`.

## Current backend endpoints (`apps/api/src/http/routes.ts`)

Auth: `POST /api/auth/login|logout`, `GET /api/auth/me`

Webhook: `POST /webhooks/whatsapp` (secret, normalize, claim, ingest)

Dev: `POST /api/dev/inbound` (non-production)

Dashboard (cookie session):

- Readiness + `GET /api/analytics/overview` (today-only, no charts/funnel)
- Conversations list/detail/read/takeover/release/send
- Customers list/detail/patch/export/delete (no create; list capped at 100)
- Appointments list/create/reschedule/cancel/status/slots
- Services list/create/patch (no archive/duplicate/safe-delete)
- Barbers list/create/patch/hours (breaks/time-off APIs unused)
- Knowledge CRUD
- Business get/patch/hours/blocked-times (no special-hours/holiday UI wiring)
- `GET/PATCH /api/ai` — **returns `baseUrl`, `envModel`, `apiKeyConfigured`**
- WhatsApp get/connect/disconnect — returns provider name + live errors
- `GET /api/logs` — **raw `system_events` + `audit_logs`**
- Templates patch, admin user create

SSE: `GET /realtime/events`

Missing or incomplete for V2: search, notifications, conversation activity timeline, paginated inbox, rich customer profile, analytics ranges, conversion funnel, WhatsApp QR polling/friendly errors, service archive, barber breaks editor, special days UI, booking/automation settings as owner policies, human-send → HUMAN_ACTIVE.

## Database entities (`apps/api/src/db/schema.ts` + `drizzle/0001_init.sql`)

Present and worth keeping: users, sessions, customers, tags, conversations, messages, message_events, summaries, processed_provider_events, tool_invocations, services, barbers, barber_services, business_hours, barber_hours, barber_breaks, barber_time_off, special_hours, holidays, blocked_times, appointments (GiST no-overlap), knowledge, business_settings, ai_settings, whatsapp_instances, notification_templates/jobs, audit_logs, system_events.

Gaps for V2:

- No `ai_events` (operational funnel)
- No owner notifications table
- No queue outbox / processed_jobs
- No `conversations.turn_version`
- No service `buffer_before` / `archived_at`
- No barber `photo_url`
- Booking policy flags incomplete (same-day, WhatsApp cancel/reschedule, cancellation cutoff, auto reschedule/cancel, escalate flags)
- AI tone is a free-text prompt, not an owner preset

PostgreSQL remains source of truth. Pass 1 correctly refused to store history in anything else.

## WhatsApp implementation

Adapter pattern: `WhatsAppProvider` with `mock` | `evo-go` | `evolution` (`apps/api/src/whatsapp`). Normalization + webhook idempotency via `processed_provider_events`. Inbound persist is solid. Outbound currently calls Evolution/mock **directly from the API process**. Mock provider has no QR state machine. Dashboard connect is a single button with raw `lastError`.

## Booking engine

`scheduling/engine.ts` + `booking.ts`: slot math in America/Los_Angeles, buffers, hours, holidays, blocks, `pg_advisory_xact_lock` per barber, GiST exclusion. **Do not rewrite.** Extend with owner policy flags (same-day, max advance clamp, buffer-before, WhatsApp cancel/reschedule gates). Duration/price still owner-owned; seed remains UNCONFIRMED until the owner confirms.

## AI tools

Server-side tools only (`ai/tools.ts`): business info, services, slots, create/reschedule/cancel, knowledge, handoff. Orchestrator in `ai/orchestrator.ts` with tool loop. Model/base URL/key already come from env in `ai/provider.ts`, but the dashboard still lets the owner override model and see the endpoint. Tool invocations are stored — that is the right substrate for an **operational activity timeline** (not chain-of-thought).

## Realtime

In-process SSE (`http/realtime.ts`). Fine for a single API replica. Inbox already listens. V2 must also push appointments, WhatsApp status, notifications, unread counts. Redis is for short-lived presence/locks, not a second message store.

## Authentication

scrypt passwords, httpOnly `brazucas_session`, rate-limited login. Keep.

## Tests

Unit: language, datetime, slots, webhook normalize, EN/PT scenarios (23). Integration: double-book, cancel frees slot, idempotency, webhook uniqueness. **Missing:** fragmented WhatsApp turns, per-conversation serialization vs parallel customers, RabbitMQ redelivery, AI timeout copy, Playwright owner flows, visual QA.

## Dead / unused / thin

- `barber_breaks`, `barber_time_off`, `special_hours`, `holidays`, `customer_tags` exist in schema with little or no owner UI.
- In-process `setInterval` reminders (`jobs/reminders.ts`) — move onto durable queues.
- In-process debounce `Map` in `pipeline.ts` — lost on API restart; must become Redis + queue.
- `/ai` and `/logs` pages; technical fields on `/api/ai` and `/api/logs`.
- Readiness item `ai_configured` leaks `AI_API_KEY` / model name into the owner payload.

## Technical configuration currently exposed in UI

Confirmed in `apps/web/src/app/ai/page.tsx`:

- AI endpoint (`baseUrl`)
- Env model name
- Whether `AI_API_KEY` is configured
- Dashboard model override
- Debounce milliseconds (infrastructure)

Confirmed in `apps/web/src/app/whatsapp/page.tsx`:

- Provider identifier (`mock` / `evo-go` / `evolution`)
- Instance name
- Raw `lastError` (can be `ECONNREFUSED evolution:8080`)

Confirmed in `apps/web/src/app/logs/page.tsx`:

- System event stream and audit dump

`NAV_ITEMS` advertises all of the above.

## What to preserve

- Fastify app, Drizzle schema/migrations, postgres.js
- Scheduling engine + overlap protection + advisory locks
- WhatsApp adapter + webhook normalization + event claim
- Customer/conversation/message persistence
- AI orchestrator + tools + knowledge retrieval
- Auth + SSE
- Verified Brazuca's seed (no invented prices)
- EN/PT language behavior
- Appointment idempotency keys

## What this pass adds

1. Redis: fragment buffer, debounce generation, conversation processing lock, short cache.
2. RabbitMQ: inbound → aggregate → AI → outbound, reminders, follow-ups, DLQ, retries. Postgres outbox so messages survive broker restart.
3. Separate worker process (`apps/api` worker entry / Compose `worker`).
4. Turn versioning so a late “actually 4” discards a stale AI reply.
5. Owner dashboard V2: business OS, no infrastructure screens.
6. Operational `ai_events`, owner notifications, analytics/funnel.
7. WhatsApp QR connection experience with friendly errors.

## Non-goals

Do not move message history into Redis. Do not put RabbitMQ admin in the dashboard. Do not invent business prices. Do not expose model/provider/env to the owner.
