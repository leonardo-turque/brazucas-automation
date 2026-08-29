# Database

PostgreSQL 16. Migrations live in `apps/api/drizzle/*.sql` and are applied by `npm run db:migrate`.

UUIDs, timestamptz (UTC), foreign keys, and targeted indexes. JSONB is only used for metadata, branding, and audit payloads.

## Important tables

- `users`, `sessions` — dashboard auth
- `customers`, `customer_tags` — CRM (WhatsApp JID unique)
- `conversations`, `messages`, `message_events`, `conversation_summaries`
- `processed_provider_events` — webhook idempotency
- `tool_invocations` — AI tool audit + idempotency keys
- `services`, `barbers`, `barber_services`
- `business_hours`, `barber_hours`, `barber_breaks`, `barber_time_off`, `special_hours`, `holidays`, `blocked_times`
- `appointments` — **exclusion constraint** `appointments_no_overlap` on `(barber_id, tstzrange(starts_at, ends_at))` where status is PENDING or CONFIRMED
- `knowledge_entries` — FTS (`tsvector`)
- `business_settings`, `ai_settings`
- `whatsapp_instances`
- `notification_templates`, `notification_jobs`
- `ai_events` — operational funnel (not chain-of-thought)
- `owner_notifications` — shop alerts
- `queue_outbox`, `processed_jobs` — durable enqueue + job idempotency


## Overlap protection

Two layers:

1. `pg_advisory_xact_lock` on `barber:{id}` inside the booking transaction
2. GiST exclusion constraint so a race cannot insert two active intervals

## Indexes (query patterns)

Customer JID/phone, conversation recency, provider message id, appointment start/barber/status, unread conversations, knowledge search.

## Backups

See `docs/deployment.md`.
