export const LOCALES = ["en", "pt"] as const;
export type Locale = (typeof LOCALES)[number];

export const USER_ROLES = ["ADMIN", "MANAGER", "BARBER"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const APPOINTMENT_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
  "NO_SHOW",
] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const ACTIVE_APPOINTMENT_STATUSES: AppointmentStatus[] = ["PENDING", "CONFIRMED"];

export const APPOINTMENT_SOURCES = ["WHATSAPP", "DASHBOARD", "MANUAL"] as const;
export type AppointmentSource = (typeof APPOINTMENT_SOURCES)[number];

export const CONVERSATION_STATES = ["AI_ACTIVE", "HUMAN_ACTIVE", "WAITING_FOR_HUMAN"] as const;
export type ConversationState = (typeof CONVERSATION_STATES)[number];

export const MESSAGE_DIRECTIONS = ["INBOUND", "OUTBOUND"] as const;
export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

export const MESSAGE_TYPES = [
  "TEXT",
  "IMAGE",
  "AUDIO",
  "DOCUMENT",
  "CONTACT",
  "STICKER",
  "LOCATION",
  "UNKNOWN",
] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const MESSAGE_STATUSES = ["PENDING", "SENT", "DELIVERED", "READ", "FAILED"] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const KNOWLEDGE_CATEGORIES = [
  "GENERAL",
  "SERVICES",
  "POLICY",
  "PAYMENT",
  "PARKING",
  "DIRECTIONS",
  "FAQ",
  "PROMOTION",
  "HOURS",
  "BOOKING",
  "OTHER",
  "INTERNAL",
] as const;
export type KnowledgeCategory = (typeof KNOWLEDGE_CATEGORIES)[number];

export const CONFIRMATION_STATUSES = ["VERIFIED", "NEEDS_CONFIRMATION", "UNCONFIRMED"] as const;
export type ConfirmationStatus = (typeof CONFIRMATION_STATUSES)[number];

export const WHATSAPP_CONNECTION_STATES = [
  "DISCONNECTED",
  "CONNECTING",
  "QR",
  "CONNECTED",
  "RECONNECTING",
] as const;
export type WhatsAppConnectionState = (typeof WHATSAPP_CONNECTION_STATES)[number];

export const NOTIFICATION_JOB_STATUSES = ["PENDING", "PROCESSING", "SENT", "SKIPPED", "FAILED"] as const;
export type NotificationJobStatus = (typeof NOTIFICATION_JOB_STATUSES)[number];

export const HANDOFF_REASONS = [
  "CUSTOMER_REQUEST",
  "COMPLAINT",
  "PAYMENT_DISPUTE",
  "UNUSUAL_REQUEST",
  "LOW_CONFIDENCE",
  "MISSING_BUSINESS_DATA",
  "REPEATED_MISUNDERSTANDING",
  "SAFETY",
  "BOOKING_DISABLED",
  "AI_FAILURE",
  "MANUAL",
] as const;
export type HandoffReason = (typeof HANDOFF_REASONS)[number];

export const BUSINESS_TIMEZONE = "America/Los_Angeles";

export const NAV_ITEMS = [
  { href: "/", id: "overview", label: "Overview" },
  { href: "/inbox", id: "inbox", label: "Inbox" },
  { href: "/appointments", id: "appointments", label: "Appointments" },
  { href: "/calendar", id: "calendar", label: "Calendar" },
  { href: "/customers", id: "customers", label: "Customers" },
  { href: "/services", id: "services", label: "Services" },
  { href: "/team", id: "team", label: "Team" },
  { href: "/knowledge", id: "knowledge", label: "Knowledge" },
  { href: "/analytics", id: "analytics", label: "Analytics" },
  { href: "/whatsapp", id: "whatsapp", label: "WhatsApp" },
  { href: "/settings", id: "settings", label: "Settings" },
] as const;

export const KNOWLEDGE_CATEGORY_LABELS: Record<(typeof KNOWLEDGE_CATEGORIES)[number], string> = {
  GENERAL: "General",
  SERVICES: "Services",
  POLICY: "Policies",
  PAYMENT: "Payments",
  PARKING: "Parking",
  DIRECTIONS: "Directions",
  FAQ: "FAQ",
  PROMOTION: "Promotions",
  HOURS: "Hours",
  BOOKING: "Booking",
  OTHER: "Other",
  INTERNAL: "Internal",
};

export const TONE_PRESETS = ["professional", "friendly", "casual"] as const;
export type TonePreset = (typeof TONE_PRESETS)[number];

export const AI_EVENT_TYPES = [
  "language_detected",
  "booking_intent_detected",
  "availability_checked",
  "slot_offered",
  "appointment_created",
  "handoff_requested",
  "knowledge_miss",
  "ai_error",
  "human_takeover",
  "returned_to_ai",
] as const;
export type AiEventType = (typeof AI_EVENT_TYPES)[number];

export type ReadinessItemId =
  | "whatsapp_connected"
  | "ai_configured"
  | "business_hours"
  | "active_service"
  | "service_durations"
  | "active_barber"
  | "barber_schedule";

export type ApiErrorBody = {
  error: string;
  code?: string;
  details?: unknown;
};
