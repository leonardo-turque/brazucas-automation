-- Brazuca's Barber Shop — initial schema
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE users (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email           TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  role            TEXT NOT NULL DEFAULT 'ADMIN' CHECK (role IN ('ADMIN', 'MANAGER', 'BARBER')),
  password_hash   TEXT NOT NULL,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at   TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      TEXT NOT NULL UNIQUE,
  expires_at      TIMESTAMPTZ NOT NULL,
  ip              TEXT,
  user_agent      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user_id_idx ON sessions(user_id);
CREATE INDEX sessions_expires_at_idx ON sessions(expires_at);

CREATE TABLE customers (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  wa_jid                TEXT NOT NULL UNIQUE,
  phone                 TEXT NOT NULL,
  display_name          TEXT,
  preferred_name        TEXT,
  preferred_language    TEXT NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'pt')),
  preferred_barber_id   UUID,
  usual_service_id      UUID,
  first_contact_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_contact_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  visit_count           INTEGER NOT NULL DEFAULT 0,
  notes                 TEXT,
  is_synthetic          BOOLEAN NOT NULL DEFAULT FALSE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX customers_phone_idx ON customers(phone);
CREATE INDEX customers_name_trgm_idx ON customers USING gin ((coalesce(preferred_name, '') || ' ' || coalesce(display_name, '')) gin_trgm_ops);

CREATE TABLE customer_tags (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL UNIQUE,
  color       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE customer_tag_assignments (
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  tag_id      UUID NOT NULL REFERENCES customer_tags(id) ON DELETE CASCADE,
  PRIMARY KEY (customer_id, tag_id)
);

CREATE TABLE conversations (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id           UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  state                 TEXT NOT NULL DEFAULT 'AI_ACTIVE'
                        CHECK (state IN ('AI_ACTIVE', 'HUMAN_ACTIVE', 'WAITING_FOR_HUMAN')),
  unread_count          INTEGER NOT NULL DEFAULT 0,
  last_message_at       TIMESTAMPTZ,
  last_message_preview  TEXT,
  last_inbound_at       TIMESTAMPTZ,
  last_outbound_at      TIMESTAMPTZ,
  language              TEXT CHECK (language IN ('en', 'pt')),
  handoff_reason        TEXT,
  suggested_reply       TEXT,
  assigned_user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (customer_id)
);
CREATE INDEX conversations_last_message_at_idx ON conversations(last_message_at DESC NULLS LAST);
CREATE INDEX conversations_state_idx ON conversations(state);
CREATE INDEX conversations_unread_idx ON conversations(unread_count) WHERE unread_count > 0;

CREATE TABLE messages (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id       UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  customer_id           UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  provider_message_id   TEXT,
  direction             TEXT NOT NULL CHECK (direction IN ('INBOUND', 'OUTBOUND')),
  sender                TEXT NOT NULL,
  recipient             TEXT NOT NULL,
  message_type          TEXT NOT NULL DEFAULT 'TEXT'
                        CHECK (message_type IN ('TEXT','IMAGE','AUDIO','DOCUMENT','CONTACT','STICKER','LOCATION','UNKNOWN')),
  text_content          TEXT,
  media_provider_id     TEXT,
  media_mime_type       TEXT,
  media_size_bytes      INTEGER,
  media_caption         TEXT,
  media_filename        TEXT,
  transcription         TEXT,
  quoted_provider_id    TEXT,
  quoted_message_id     UUID REFERENCES messages(id) ON DELETE SET NULL,
  status                TEXT NOT NULL DEFAULT 'PENDING'
                        CHECK (status IN ('PENDING','SENT','DELIVERED','READ','FAILED')),
  provider_timestamp    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ai_generated          BOOLEAN NOT NULL DEFAULT FALSE,
  human_generated       BOOLEAN NOT NULL DEFAULT FALSE,
  model_used            TEXT,
  prompt_tokens         INTEGER,
  completion_tokens     INTEGER,
  latency_ms            INTEGER,
  error                 TEXT,
  processed_at          TIMESTAMPTZ,
  metadata              JSONB,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX messages_provider_message_id_uidx ON messages(provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX messages_conversation_ts_idx ON messages(conversation_id, provider_timestamp);
CREATE INDEX messages_unprocessed_idx ON messages(conversation_id) WHERE direction = 'INBOUND' AND processed_at IS NULL;

CREATE TABLE message_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id    UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  status        TEXT NOT NULL,
  raw_event     JSONB,
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX message_events_message_id_idx ON message_events(message_id);

CREATE TABLE conversation_summaries (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id   UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  summary           TEXT NOT NULL,
  language          TEXT,
  source_through_id UUID REFERENCES messages(id) ON DELETE SET NULL,
  message_count     INTEGER NOT NULL DEFAULT 0,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX conversation_summaries_conv_idx ON conversation_summaries(conversation_id, created_at DESC);

CREATE TABLE processed_provider_events (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider      TEXT NOT NULL,
  event_id      TEXT NOT NULL,
  event_type    TEXT NOT NULL,
  processed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (provider, event_id)
);

CREATE TABLE tool_invocations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id   UUID REFERENCES conversations(id) ON DELETE SET NULL,
  customer_id       UUID REFERENCES customers(id) ON DELETE SET NULL,
  tool_name         TEXT NOT NULL,
  tool_call_id      TEXT,
  arguments         JSONB NOT NULL DEFAULT '{}'::jsonb,
  result            JSONB,
  success           BOOLEAN NOT NULL DEFAULT TRUE,
  error             TEXT,
  idempotency_key   TEXT,
  duration_ms       INTEGER,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tool_invocations_idempotency_uidx ON tool_invocations(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX tool_invocations_conv_idx ON tool_invocations(conversation_id, created_at DESC);

CREATE TABLE services (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug                  TEXT NOT NULL UNIQUE,
  name_en               TEXT NOT NULL,
  name_pt               TEXT NOT NULL,
  description_en        TEXT,
  description_pt        TEXT,
  duration_minutes      INTEGER CHECK (duration_minutes IS NULL OR duration_minutes > 0),
  buffer_minutes        INTEGER NOT NULL DEFAULT 0 CHECK (buffer_minutes >= 0),
  price_cents           INTEGER CHECK (price_cents IS NULL OR price_cents >= 0),
  currency              TEXT NOT NULL DEFAULT 'USD',
  enabled               BOOLEAN NOT NULL DEFAULT TRUE,
  bookable              BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  duration_status       TEXT NOT NULL DEFAULT 'UNCONFIRMED'
                        CHECK (duration_status IN ('VERIFIED','NEEDS_CONFIRMATION','UNCONFIRMED')),
  price_status          TEXT NOT NULL DEFAULT 'UNCONFIRMED'
                        CHECK (price_status IN ('VERIFIED','NEEDS_CONFIRMATION','UNCONFIRMED')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE barbers (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT NOT NULL,
  display_name      TEXT NOT NULL,
  active            BOOLEAN NOT NULL DEFAULT TRUE,
  bookable          BOOLEAN NOT NULL DEFAULT TRUE,
  notes             TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE customers
  ADD CONSTRAINT customers_preferred_barber_fk
  FOREIGN KEY (preferred_barber_id) REFERENCES barbers(id) ON DELETE SET NULL;
ALTER TABLE customers
  ADD CONSTRAINT customers_usual_service_fk
  FOREIGN KEY (usual_service_id) REFERENCES services(id) ON DELETE SET NULL;

CREATE TABLE barber_services (
  barber_id   UUID NOT NULL REFERENCES barbers(id) ON DELETE CASCADE,
  service_id  UUID NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  PRIMARY KEY (barber_id, service_id)
);

-- ISO weekday: 1 = Monday ... 7 = Sunday
CREATE TABLE business_hours (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  weekday       SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  closed        BOOLEAN NOT NULL DEFAULT FALSE,
  opens_at      TIME,
  closes_at     TIME,
  UNIQUE (weekday)
);

CREATE TABLE barber_hours (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  barber_id     UUID NOT NULL REFERENCES barbers(id) ON DELETE CASCADE,
  weekday       SMALLINT NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  closed        BOOLEAN NOT NULL DEFAULT FALSE,
  opens_at      TIME,
  closes_at     TIME,
  UNIQUE (barber_id, weekday)
);

CREATE TABLE barber_breaks (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  barber_id     UUID NOT NULL REFERENCES barbers(id) ON DELETE CASCADE,
  weekday       SMALLINT CHECK (weekday BETWEEN 1 AND 7),
  starts_at     TIME NOT NULL,
  ends_at       TIME NOT NULL,
  label         TEXT
);

CREATE TABLE barber_time_off (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  barber_id     UUID NOT NULL REFERENCES barbers(id) ON DELETE CASCADE,
  starts_at     TIMESTAMPTZ NOT NULL,
  ends_at       TIMESTAMPTZ NOT NULL,
  reason        TEXT,
  CHECK (ends_at > starts_at)
);

CREATE TABLE special_hours (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  date          DATE NOT NULL UNIQUE,
  closed        BOOLEAN NOT NULL DEFAULT FALSE,
  opens_at      TIME,
  closes_at     TIME,
  note          TEXT
);

CREATE TABLE holidays (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  date          DATE NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  closed        BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE blocked_times (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  barber_id     UUID REFERENCES barbers(id) ON DELETE CASCADE,
  starts_at     TIMESTAMPTZ NOT NULL,
  ends_at       TIMESTAMPTZ NOT NULL,
  reason        TEXT,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX blocked_times_range_idx ON blocked_times(starts_at, ends_at);

CREATE TABLE appointments (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id       UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  service_id        UUID NOT NULL REFERENCES services(id) ON DELETE RESTRICT,
  barber_id         UUID NOT NULL REFERENCES barbers(id) ON DELETE RESTRICT,
  starts_at         TIMESTAMPTZ NOT NULL,
  ends_at           TIMESTAMPTZ NOT NULL,
  timezone          TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  status            TEXT NOT NULL DEFAULT 'CONFIRMED'
                    CHECK (status IN ('PENDING','CONFIRMED','COMPLETED','CANCELLED','NO_SHOW')),
  source            TEXT NOT NULL DEFAULT 'WHATSAPP'
                    CHECK (source IN ('WHATSAPP','DASHBOARD','MANUAL')),
  notes             TEXT,
  cancellation_note TEXT,
  created_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  conversation_id   UUID REFERENCES conversations(id) ON DELETE SET NULL,
  idempotency_key   TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);

CREATE UNIQUE INDEX appointments_idempotency_uidx ON appointments(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX appointments_starts_at_idx ON appointments(starts_at);
CREATE INDEX appointments_barber_starts_idx ON appointments(barber_id, starts_at);
CREATE INDEX appointments_customer_idx ON appointments(customer_id, starts_at DESC);
CREATE INDEX appointments_status_idx ON appointments(status);
CREATE INDEX appointments_conversation_idx ON appointments(conversation_id);

-- CRITICAL: never double-book an active appointment for the same barber.
ALTER TABLE appointments ADD CONSTRAINT appointments_no_overlap
  EXCLUDE USING gist (
    barber_id WITH =,
    tstzrange(starts_at, ends_at, '[)') WITH &&
  )
  WHERE (status IN ('PENDING', 'CONFIRMED'));

CREATE TABLE knowledge_entries (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category      TEXT NOT NULL DEFAULT 'GENERAL'
                CHECK (category IN ('FAQ','POLICY','LOCATION','PAYMENT','PARKING','PROMOTION','HOURS','BOOKING','INTERNAL','GENERAL')),
  title_en      TEXT NOT NULL,
  title_pt      TEXT NOT NULL,
  body_en       TEXT NOT NULL,
  body_pt       TEXT NOT NULL,
  internal      BOOLEAN NOT NULL DEFAULT FALSE,
  enabled       BOOLEAN NOT NULL DEFAULT TRUE,
  confirmation  TEXT NOT NULL DEFAULT 'VERIFIED'
                CHECK (confirmation IN ('VERIFIED','NEEDS_CONFIRMATION','UNCONFIRMED')),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  search_vector TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('simple',
      coalesce(title_en,'') || ' ' || coalesce(title_pt,'') || ' ' ||
      coalesce(body_en,'') || ' ' || coalesce(body_pt,'')
    )
  ) STORED,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX knowledge_entries_search_idx ON knowledge_entries USING gin (search_vector);
CREATE INDEX knowledge_entries_category_idx ON knowledge_entries(category) WHERE enabled = TRUE;

CREATE TABLE business_settings (
  id                      TEXT PRIMARY KEY DEFAULT 'default',
  legal_name              TEXT NOT NULL,
  short_name              TEXT NOT NULL,
  timezone                TEXT NOT NULL DEFAULT 'America/Los_Angeles',
  address_street          TEXT,
  address_city            TEXT,
  address_region          TEXT,
  address_postal          TEXT,
  address_country         TEXT DEFAULT 'US',
  phone_e164              TEXT,
  phone_display           TEXT,
  whatsapp_e164           TEXT,
  website                 TEXT,
  instagram               TEXT,
  facebook                TEXT,
  google_maps_url         TEXT,
  latitude                DOUBLE PRECISION,
  longitude               DOUBLE PRECISION,
  slot_interval_minutes   INTEGER NOT NULL DEFAULT 30,
  min_notice_minutes      INTEGER NOT NULL DEFAULT 60,
  max_advance_days        INTEGER NOT NULL DEFAULT 45,
  booking_buffer_minutes  INTEGER NOT NULL DEFAULT 0,
  auto_booking_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
  followup_enabled        BOOLEAN NOT NULL DEFAULT FALSE,
  reminder_24h_enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  reminder_2h_enabled     BOOLEAN NOT NULL DEFAULT FALSE,
  google_review_url       TEXT,
  branding                JSONB NOT NULL DEFAULT '{}'::jsonb,
  hours_confirmation      TEXT NOT NULL DEFAULT 'VERIFIED',
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE ai_settings (
  id                        TEXT PRIMARY KEY DEFAULT 'default',
  enabled                   BOOLEAN NOT NULL DEFAULT TRUE,
  replies_enabled           BOOLEAN NOT NULL DEFAULT TRUE,
  model                     TEXT,
  temperature               DOUBLE PRECISION NOT NULL DEFAULT 0.4,
  max_output_tokens         INTEGER NOT NULL DEFAULT 400,
  english_enabled           BOOLEAN NOT NULL DEFAULT TRUE,
  portuguese_enabled        BOOLEAN NOT NULL DEFAULT TRUE,
  default_language          TEXT NOT NULL DEFAULT 'en',
  tone                      TEXT NOT NULL DEFAULT 'friendly, concise, confident receptionist at a quality Los Angeles barbershop',
  handoff_sensitivity       TEXT NOT NULL DEFAULT 'medium' CHECK (handoff_sensitivity IN ('low','medium','high')),
  debounce_ms               INTEGER NOT NULL DEFAULT 2000,
  summarize_after_messages  INTEGER NOT NULL DEFAULT 24,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE whatsapp_instances (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider              TEXT NOT NULL,
  instance_name         TEXT NOT NULL UNIQUE,
  phone                 TEXT,
  status                TEXT NOT NULL DEFAULT 'DISCONNECTED'
                        CHECK (status IN ('DISCONNECTED','CONNECTING','QR','CONNECTED','RECONNECTING')),
  qr_base64             TEXT,
  last_qr_at            TIMESTAMPTZ,
  last_connected_at     TIMESTAMPTZ,
  last_inbound_at       TIMESTAMPTZ,
  last_outbound_at      TIMESTAMPTZ,
  last_error            TEXT,
  metadata              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notification_templates (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  body_en       TEXT NOT NULL,
  body_pt       TEXT NOT NULL,
  enabled       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE notification_jobs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type              TEXT NOT NULL,
  appointment_id    UUID REFERENCES appointments(id) ON DELETE CASCADE,
  customer_id       UUID REFERENCES customers(id) ON DELETE CASCADE,
  scheduled_for     TIMESTAMPTZ NOT NULL,
  status            TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING','PROCESSING','SENT','SKIPPED','FAILED')),
  attempts          INTEGER NOT NULL DEFAULT 0,
  last_error        TEXT,
  payload           JSONB NOT NULL DEFAULT '{}'::jsonb,
  sent_at           TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX notification_jobs_type_appt_uidx ON notification_jobs(type, appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX notification_jobs_due_idx ON notification_jobs(status, scheduled_for);

CREATE TABLE audit_logs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_label   TEXT,
  action        TEXT NOT NULL,
  entity_type   TEXT NOT NULL,
  entity_id     TEXT,
  before        JSONB,
  after         JSONB,
  ip            TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_created_at_idx ON audit_logs(created_at DESC);
CREATE INDEX audit_logs_entity_idx ON audit_logs(entity_type, entity_id);

CREATE TABLE system_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  level           TEXT NOT NULL DEFAULT 'info' CHECK (level IN ('debug','info','warn','error')),
  type            TEXT NOT NULL,
  message         TEXT NOT NULL,
  conversation_id UUID,
  customer_id     UUID,
  appointment_id  UUID,
  provider_message_id TEXT,
  request_id      TEXT,
  details         JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX system_events_created_at_idx ON system_events(created_at DESC);
CREATE INDEX system_events_level_idx ON system_events(level, created_at DESC);
CREATE INDEX system_events_type_idx ON system_events(type, created_at DESC);

-- schema_migrations is owned by the migrator (see src/db/migrate.ts)
