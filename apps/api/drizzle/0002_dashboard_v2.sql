ALTER TABLE conversations ADD COLUMN IF NOT EXISTS turn_version INTEGER NOT NULL DEFAULT 0;

ALTER TABLE services ADD COLUMN IF NOT EXISTS buffer_before_minutes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE services ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

ALTER TABLE barbers ADD COLUMN IF NOT EXISTS photo_url TEXT;

ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS allow_same_day_booking BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS allow_reschedule BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS allow_cancel BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS allow_reschedule_whatsapp BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS allow_cancel_whatsapp BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS cancellation_cutoff_minutes INTEGER NOT NULL DEFAULT 120;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS auto_reschedule_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS auto_cancel_enabled BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS escalate_complaints BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS escalate_unknown BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS tone_preset TEXT NOT NULL DEFAULT 'friendly';
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS custom_instructions TEXT;

CREATE TABLE IF NOT EXISTS ai_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID REFERENCES conversations(id) ON DELETE CASCADE,
  customer_id     UUID REFERENCES customers(id) ON DELETE CASCADE,
  appointment_id  UUID REFERENCES appointments(id) ON DELETE SET NULL,
  type            TEXT NOT NULL,
  payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_events_type_created_idx ON ai_events(type, created_at);
CREATE INDEX IF NOT EXISTS ai_events_conversation_idx ON ai_events(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS owner_notifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  entity_type TEXT,
  entity_id   TEXT,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS owner_notifications_unread_idx ON owner_notifications(read_at, created_at DESC);

CREATE TABLE IF NOT EXISTS queue_outbox (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  queue            TEXT NOT NULL,
  payload          JSONB NOT NULL,
  idempotency_key  TEXT,
  available_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at     TIMESTAMPTZ,
  attempts         INTEGER NOT NULL DEFAULT 0,
  last_error       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS queue_outbox_idempotency_uidx ON queue_outbox(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS queue_outbox_unpublished_idx ON queue_outbox(published_at, available_at) WHERE published_at IS NULL;

CREATE TABLE IF NOT EXISTS processed_jobs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key  TEXT NOT NULL UNIQUE,
  queue            TEXT NOT NULL,
  result           JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS processed_jobs_created_idx ON processed_jobs(created_at);

CREATE INDEX IF NOT EXISTS messages_unprocessed_inbound_idx
  ON messages(conversation_id, provider_timestamp)
  WHERE processed_at IS NULL AND direction = 'INBOUND';
