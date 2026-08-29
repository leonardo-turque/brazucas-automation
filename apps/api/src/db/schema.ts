import {
  boolean,
  customType,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  role: text("role").notNull().default("ADMIN"),
  passwordHash: text("password_hash").notNull(),
  active: boolean("active").notNull().default(true),
  lastLoginAt: tstz("last_login_at"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: tstz("expires_at").notNull(),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId), index("sessions_expires_at_idx").on(t.expiresAt)],
);

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    waJid: text("wa_jid").notNull().unique(),
    phone: text("phone").notNull(),
    displayName: text("display_name"),
    preferredName: text("preferred_name"),
    preferredLanguage: text("preferred_language").notNull().default("en"),
    preferredBarberId: uuid("preferred_barber_id"),
    usualServiceId: uuid("usual_service_id"),
    firstContactAt: tstz("first_contact_at").notNull().defaultNow(),
    lastContactAt: tstz("last_contact_at").notNull().defaultNow(),
    visitCount: integer("visit_count").notNull().default(0),
    notes: text("notes"),
    isSynthetic: boolean("is_synthetic").notNull().default(false),
    createdAt: tstz("created_at").notNull().defaultNow(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [index("customers_phone_idx").on(t.phone)],
);

export const customerTags = pgTable("customer_tags", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  color: text("color"),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const customerTagAssignments = pgTable(
  "customer_tag_assignments",
  {
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    tagId: uuid("tag_id")
      .notNull()
      .references(() => customerTags.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.customerId, t.tagId] })],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" })
      .unique(),
    state: text("state").notNull().default("AI_ACTIVE"),
    unreadCount: integer("unread_count").notNull().default(0),
    lastMessageAt: tstz("last_message_at"),
    lastMessagePreview: text("last_message_preview"),
    lastInboundAt: tstz("last_inbound_at"),
    lastOutboundAt: tstz("last_outbound_at"),
    language: text("language"),
    handoffReason: text("handoff_reason"),
    suggestedReply: text("suggested_reply"),
    assignedUserId: uuid("assigned_user_id").references(() => users.id, { onDelete: "set null" }),
    turnVersion: integer("turn_version").notNull().default(0),
    createdAt: tstz("created_at").notNull().defaultNow(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("conversations_last_message_at_idx").on(t.lastMessageAt),
    index("conversations_state_idx").on(t.state),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    providerMessageId: text("provider_message_id"),
    direction: text("direction").notNull(),
    sender: text("sender").notNull(),
    recipient: text("recipient").notNull(),
    messageType: text("message_type").notNull().default("TEXT"),
    textContent: text("text_content"),
    mediaProviderId: text("media_provider_id"),
    mediaMimeType: text("media_mime_type"),
    mediaSizeBytes: integer("media_size_bytes"),
    mediaCaption: text("media_caption"),
    mediaFilename: text("media_filename"),
    transcription: text("transcription"),
    quotedProviderId: text("quoted_provider_id"),
    quotedMessageId: uuid("quoted_message_id"),
    status: text("status").notNull().default("PENDING"),
    providerTimestamp: tstz("provider_timestamp").notNull().defaultNow(),
    aiGenerated: boolean("ai_generated").notNull().default(false),
    humanGenerated: boolean("human_generated").notNull().default(false),
    modelUsed: text("model_used"),
    promptTokens: integer("prompt_tokens"),
    completionTokens: integer("completion_tokens"),
    latencyMs: integer("latency_ms"),
    error: text("error"),
    processedAt: tstz("processed_at"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("messages_provider_message_id_uidx").on(t.providerMessageId),
    index("messages_conversation_ts_idx").on(t.conversationId, t.providerTimestamp),
  ],
);

export const messageEvents = pgTable("message_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  messageId: uuid("message_id")
    .notNull()
    .references(() => messages.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
  rawEvent: jsonb("raw_event"),
  occurredAt: tstz("occurred_at").notNull().defaultNow(),
});

export const conversationSummaries = pgTable("conversation_summaries", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => conversations.id, { onDelete: "cascade" }),
  summary: text("summary").notNull(),
  language: text("language"),
  sourceThroughId: uuid("source_through_id"),
  messageCount: integer("message_count").notNull().default(0),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const processedProviderEvents = pgTable("processed_provider_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: text("provider").notNull(),
  eventId: text("event_id").notNull(),
  eventType: text("event_type").notNull(),
  processedAt: tstz("processed_at").notNull().defaultNow(),
});

export const toolInvocations = pgTable("tool_invocations", {
  id: uuid("id").primaryKey().defaultRandom(),
  conversationId: uuid("conversation_id"),
  customerId: uuid("customer_id"),
  toolName: text("tool_name").notNull(),
  toolCallId: text("tool_call_id"),
  arguments: jsonb("arguments").notNull().default({}),
  result: jsonb("result"),
  success: boolean("success").notNull().default(true),
  error: text("error"),
  idempotencyKey: text("idempotency_key"),
  durationMs: integer("duration_ms"),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const services = pgTable("services", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  nameEn: text("name_en").notNull(),
  namePt: text("name_pt").notNull(),
  descriptionEn: text("description_en"),
  descriptionPt: text("description_pt"),
  durationMinutes: integer("duration_minutes"),
  bufferMinutes: integer("buffer_minutes").notNull().default(0),
  bufferBeforeMinutes: integer("buffer_before_minutes").notNull().default(0),
  priceCents: integer("price_cents"),
  currency: text("currency").notNull().default("USD"),
  enabled: boolean("enabled").notNull().default(true),
  bookable: boolean("bookable").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  durationStatus: text("duration_status").notNull().default("UNCONFIRMED"),
  priceStatus: text("price_status").notNull().default("UNCONFIRMED"),
  archivedAt: tstz("archived_at"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

export const barbers = pgTable("barbers", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  displayName: text("display_name").notNull(),
  photoUrl: text("photo_url"),
  active: boolean("active").notNull().default(true),
  bookable: boolean("bookable").notNull().default(true),
  notes: text("notes"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

export const barberServices = pgTable(
  "barber_services",
  {
    barberId: uuid("barber_id")
      .notNull()
      .references(() => barbers.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.barberId, t.serviceId] })],
);

export const businessHours = pgTable("business_hours", {
  id: uuid("id").primaryKey().defaultRandom(),
  weekday: smallint("weekday").notNull(),
  closed: boolean("closed").notNull().default(false),
  opensAt: time("opens_at"),
  closesAt: time("closes_at"),
});

export const barberHours = pgTable("barber_hours", {
  id: uuid("id").primaryKey().defaultRandom(),
  barberId: uuid("barber_id")
    .notNull()
    .references(() => barbers.id, { onDelete: "cascade" }),
  weekday: smallint("weekday").notNull(),
  closed: boolean("closed").notNull().default(false),
  opensAt: time("opens_at"),
  closesAt: time("closes_at"),
});

export const barberBreaks = pgTable("barber_breaks", {
  id: uuid("id").primaryKey().defaultRandom(),
  barberId: uuid("barber_id")
    .notNull()
    .references(() => barbers.id, { onDelete: "cascade" }),
  weekday: smallint("weekday"),
  startsAt: time("starts_at").notNull(),
  endsAt: time("ends_at").notNull(),
  label: text("label"),
});

export const barberTimeOff = pgTable("barber_time_off", {
  id: uuid("id").primaryKey().defaultRandom(),
  barberId: uuid("barber_id")
    .notNull()
    .references(() => barbers.id, { onDelete: "cascade" }),
  startsAt: tstz("starts_at").notNull(),
  endsAt: tstz("ends_at").notNull(),
  reason: text("reason"),
});

export const specialHours = pgTable("special_hours", {
  id: uuid("id").primaryKey().defaultRandom(),
  date: text("date").notNull().unique(),
  closed: boolean("closed").notNull().default(false),
  opensAt: time("opens_at"),
  closesAt: time("closes_at"),
  note: text("note"),
});

export const holidays = pgTable("holidays", {
  id: uuid("id").primaryKey().defaultRandom(),
  date: text("date").notNull().unique(),
  name: text("name").notNull(),
  closed: boolean("closed").notNull().default(true),
});

export const blockedTimes = pgTable("blocked_times", {
  id: uuid("id").primaryKey().defaultRandom(),
  barberId: uuid("barber_id").references(() => barbers.id, { onDelete: "cascade" }),
  startsAt: tstz("starts_at").notNull(),
  endsAt: tstz("ends_at").notNull(),
  reason: text("reason"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "restrict" }),
    barberId: uuid("barber_id")
      .notNull()
      .references(() => barbers.id, { onDelete: "restrict" }),
    startsAt: tstz("starts_at").notNull(),
    endsAt: tstz("ends_at").notNull(),
    timezone: text("timezone").notNull().default("America/Los_Angeles"),
    status: text("status").notNull().default("CONFIRMED"),
    source: text("source").notNull().default("WHATSAPP"),
    notes: text("notes"),
    cancellationNote: text("cancellation_note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    idempotencyKey: text("idempotency_key"),
    createdAt: tstz("created_at").notNull().defaultNow(),
    updatedAt: tstz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("appointments_idempotency_uidx").on(t.idempotencyKey),
    index("appointments_starts_at_idx").on(t.startsAt),
    index("appointments_barber_starts_idx").on(t.barberId, t.startsAt),
    index("appointments_customer_idx").on(t.customerId, t.startsAt),
    index("appointments_status_idx").on(t.status),
  ],
);

export const knowledgeEntries = pgTable("knowledge_entries", {
  id: uuid("id").primaryKey().defaultRandom(),
  category: text("category").notNull().default("GENERAL"),
  titleEn: text("title_en").notNull(),
  titlePt: text("title_pt").notNull(),
  bodyEn: text("body_en").notNull(),
  bodyPt: text("body_pt").notNull(),
  internal: boolean("internal").notNull().default(false),
  enabled: boolean("enabled").notNull().default(true),
  confirmation: text("confirmation").notNull().default("VERIFIED"),
  sortOrder: integer("sort_order").notNull().default(0),
  searchVector: tsvector("search_vector"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

export const businessSettings = pgTable("business_settings", {
  id: text("id").primaryKey().default("default"),
  legalName: text("legal_name").notNull(),
  shortName: text("short_name").notNull(),
  timezone: text("timezone").notNull().default("America/Los_Angeles"),
  addressStreet: text("address_street"),
  addressCity: text("address_city"),
  addressRegion: text("address_region"),
  addressPostal: text("address_postal"),
  addressCountry: text("address_country").default("US"),
  phoneE164: text("phone_e164"),
  phoneDisplay: text("phone_display"),
  whatsappE164: text("whatsapp_e164"),
  website: text("website"),
  instagram: text("instagram"),
  facebook: text("facebook"),
  googleMapsUrl: text("google_maps_url"),
  latitude: doublePrecision("latitude"),
  longitude: doublePrecision("longitude"),
  slotIntervalMinutes: integer("slot_interval_minutes").notNull().default(30),
  minNoticeMinutes: integer("min_notice_minutes").notNull().default(60),
  maxAdvanceDays: integer("max_advance_days").notNull().default(45),
  bookingBufferMinutes: integer("booking_buffer_minutes").notNull().default(0),
  allowSameDayBooking: boolean("allow_same_day_booking").notNull().default(true),
  allowReschedule: boolean("allow_reschedule").notNull().default(true),
  allowCancel: boolean("allow_cancel").notNull().default(true),
  allowRescheduleWhatsapp: boolean("allow_reschedule_whatsapp").notNull().default(true),
  allowCancelWhatsapp: boolean("allow_cancel_whatsapp").notNull().default(true),
  cancellationCutoffMinutes: integer("cancellation_cutoff_minutes").notNull().default(120),
  autoRescheduleEnabled: boolean("auto_reschedule_enabled").notNull().default(false),
  autoCancelEnabled: boolean("auto_cancel_enabled").notNull().default(false),
  escalateComplaints: boolean("escalate_complaints").notNull().default(true),
  escalateUnknown: boolean("escalate_unknown").notNull().default(true),
  autoBookingEnabled: boolean("auto_booking_enabled").notNull().default(false),
  followupEnabled: boolean("followup_enabled").notNull().default(false),
  reminder24hEnabled: boolean("reminder_24h_enabled").notNull().default(true),
  reminder2hEnabled: boolean("reminder_2h_enabled").notNull().default(false),
  googleReviewUrl: text("google_review_url"),
  branding: jsonb("branding").notNull().default(sql`'{}'::jsonb`),
  hoursConfirmation: text("hours_confirmation").notNull().default("VERIFIED"),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

export const aiSettings = pgTable("ai_settings", {
  id: text("id").primaryKey().default("default"),
  enabled: boolean("enabled").notNull().default(true),
  repliesEnabled: boolean("replies_enabled").notNull().default(true),
  model: text("model"),
  temperature: doublePrecision("temperature").notNull().default(0.4),
  maxOutputTokens: integer("max_output_tokens").notNull().default(400),
  englishEnabled: boolean("english_enabled").notNull().default(true),
  portugueseEnabled: boolean("portuguese_enabled").notNull().default(true),
  defaultLanguage: text("default_language").notNull().default("en"),
  tone: text("tone")
    .notNull()
    .default("friendly, concise, confident receptionist at a quality Los Angeles barbershop"),
  tonePreset: text("tone_preset").notNull().default("friendly"),
  customInstructions: text("custom_instructions"),
  handoffSensitivity: text("handoff_sensitivity").notNull().default("medium"),
  debounceMs: integer("debounce_ms").notNull().default(2000),
  summarizeAfterMessages: integer("summarize_after_messages").notNull().default(24),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

export const whatsappInstances = pgTable("whatsapp_instances", {
  id: uuid("id").primaryKey().defaultRandom(),
  provider: text("provider").notNull(),
  instanceName: text("instance_name").notNull().unique(),
  phone: text("phone"),
  status: text("status").notNull().default("DISCONNECTED"),
  qrBase64: text("qr_base64"),
  lastQrAt: tstz("last_qr_at"),
  lastConnectedAt: tstz("last_connected_at"),
  lastInboundAt: tstz("last_inbound_at"),
  lastOutboundAt: tstz("last_outbound_at"),
  lastError: text("last_error"),
  metadata: jsonb("metadata").notNull().default(sql`'{}'::jsonb`),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

export const notificationTemplates = pgTable("notification_templates", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  bodyEn: text("body_en").notNull(),
  bodyPt: text("body_pt").notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at").notNull().defaultNow(),
});

export const notificationJobs = pgTable("notification_jobs", {
  id: uuid("id").primaryKey().defaultRandom(),
  type: text("type").notNull(),
  appointmentId: uuid("appointment_id").references(() => appointments.id, { onDelete: "cascade" }),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
  scheduledFor: tstz("scheduled_for").notNull(),
  status: text("status").notNull().default("PENDING"),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
  sentAt: tstz("sent_at"),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
  actorLabel: text("actor_label"),
  action: text("action").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  ip: text("ip"),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const systemEvents = pgTable("system_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  level: text("level").notNull().default("info"),
  type: text("type").notNull(),
  message: text("message").notNull(),
  conversationId: uuid("conversation_id"),
  customerId: uuid("customer_id"),
  appointmentId: uuid("appointment_id"),
  providerMessageId: text("provider_message_id"),
  requestId: text("request_id"),
  details: jsonb("details"),
  createdAt: tstz("created_at").notNull().defaultNow(),
});

export const aiEvents = pgTable(
  "ai_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
    appointmentId: uuid("appointment_id").references(() => appointments.id, { onDelete: "set null" }),
    type: text("type").notNull(),
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("ai_events_type_created_idx").on(t.type, t.createdAt), index("ai_events_conversation_idx").on(t.conversationId, t.createdAt)],
);

export const ownerNotifications = pgTable(
  "owner_notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    readAt: tstz("read_at"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("owner_notifications_unread_idx").on(t.readAt, t.createdAt)],
);

export const queueOutbox = pgTable(
  "queue_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    queue: text("queue").notNull(),
    payload: jsonb("payload").notNull(),
    idempotencyKey: text("idempotency_key"),
    availableAt: tstz("available_at").notNull().defaultNow(),
    publishedAt: tstz("published_at"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("queue_outbox_idempotency_uidx").on(t.idempotencyKey),
    index("queue_outbox_unpublished_idx").on(t.publishedAt, t.availableAt),
  ],
);

export const processedJobs = pgTable(
  "processed_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    idempotencyKey: text("idempotency_key").notNull().unique(),
    queue: text("queue").notNull(),
    result: jsonb("result"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("processed_jobs_created_idx").on(t.createdAt)],
);

export const customersRelations = relations(customers, ({ many, one }) => ({
  conversations: many(conversations),
  appointments: many(appointments),
  preferredBarber: one(barbers, { fields: [customers.preferredBarberId], references: [barbers.id] }),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  customer: one(customers, { fields: [conversations.customerId], references: [customers.id] }),
  messages: many(messages),
}));

export const appointmentsRelations = relations(appointments, ({ one }) => ({
  customer: one(customers, { fields: [appointments.customerId], references: [customers.id] }),
  service: one(services, { fields: [appointments.serviceId], references: [services.id] }),
  barber: one(barbers, { fields: [appointments.barberId], references: [barbers.id] }),
}));
