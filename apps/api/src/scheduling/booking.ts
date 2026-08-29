import { and, eq, gte, inArray, lte, ne, or, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { ACTIVE_APPOINTMENT_STATUSES } from "@brazucas/shared";
import { getDb, getSql } from "../db/client.js";
import {
  appointments,
  barberBreaks,
  barberHours,
  barberTimeOff,
  blockedTimes,
  businessHours,
  businessSettings,
  holidays,
  services,
  specialHours,
} from "../db/schema.js";
import { DEFAULT_TZ } from "../lib/datetime.js";
import { log } from "../lib/logger.js";
import {
  computeAvailableSlots,
  validateAppointmentWindow,
  type BusyBlock,
  type HoursRow,
} from "./engine.js";

const ACTIVE = [...ACTIVE_APPOINTMENT_STATUSES];

function asHours(rows: Array<{ weekday: number; closed: boolean; opensAt: string | null; closesAt: string | null }>): HoursRow[] {
  return rows.map((r) => ({
    weekday: Number(r.weekday),
    closed: r.closed,
    opensAt: r.opensAt,
    closesAt: r.closesAt,
  }));
}

function dateOnly(value: unknown): string {
  if (typeof value === "string") return value.slice(0, 10);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

export async function loadScheduleContext() {
  const db = getDb();
  const [shopHours, special, hols, settings] = await Promise.all([
    db.select().from(businessHours),
    db.select().from(specialHours),
    db.select().from(holidays),
    db.select().from(businessSettings).limit(1),
  ]);
  const biz = settings[0];
  if (!biz) throw new Error("business_settings missing");
  return {
    biz,
    shopHours: asHours(shopHours),
    specialHours: special.map((s) => ({
      date: dateOnly(s.date),
      closed: s.closed,
      opensAt: s.opensAt,
      closesAt: s.closesAt,
    })),
    holidays: hols.map((h) => ({ date: dateOnly(h.date), closed: h.closed })),
  };
}

export async function loadBarberContext(barberId: string, rangeStart: Date, rangeEnd: Date, ignoreAppointmentId?: string) {
  const db = getDb();
  const [hours, breaks, timeOff, blocked, existing] = await Promise.all([
    db.select().from(barberHours).where(eq(barberHours.barberId, barberId)),
    db.select().from(barberBreaks).where(eq(barberBreaks.barberId, barberId)),
    db
      .select()
      .from(barberTimeOff)
      .where(and(eq(barberTimeOff.barberId, barberId), lte(barberTimeOff.startsAt, rangeEnd), gte(barberTimeOff.endsAt, rangeStart))),
    db
      .select()
      .from(blockedTimes)
      .where(
        and(
          or(eq(blockedTimes.barberId, barberId), sql`${blockedTimes.barberId} IS NULL`),
          lte(blockedTimes.startsAt, rangeEnd),
          gte(blockedTimes.endsAt, rangeStart),
        ),
      ),
    db
      .select({ id: appointments.id, startsAt: appointments.startsAt, endsAt: appointments.endsAt })
      .from(appointments)
      .where(
        and(
          eq(appointments.barberId, barberId),
          inArray(appointments.status, ACTIVE),
          lte(appointments.startsAt, rangeEnd),
          gte(appointments.endsAt, rangeStart),
          ignoreAppointmentId ? ne(appointments.id, ignoreAppointmentId) : sql`true`,
        ),
      ),
  ]);
  return {
    barberHours: asHours(hours),
    breaks: breaks.map((b) => ({
      weekday: b.weekday,
      startsAt: b.startsAt,
      endsAt: b.endsAt,
    })),
    timeOff: timeOff.map((t) => ({ start: t.startsAt, end: t.endsAt })) satisfies BusyBlock[],
    blocked: blocked.map((t) => ({ start: t.startsAt, end: t.endsAt })) satisfies BusyBlock[],
    existing: existing.map((t) => ({ start: t.startsAt, end: t.endsAt })) satisfies BusyBlock[],
  };
}

export async function getAvailableSlots(opts: {
  barberId: string;
  serviceId: string;
  from: Date;
  to: Date;
}) {
  const db = getDb();
  const [service] = await db.select().from(services).where(eq(services.id, opts.serviceId)).limit(1);
  if (!service) return { ok: false as const, reason: "unknown_service", slots: [] as Date[] };
  if (!service.durationMinutes) {
    return { ok: false as const, reason: "duration_unconfirmed", slots: [] as Date[] };
  }
  if (!service.enabled || !service.bookable || service.archivedAt) {
    return { ok: false as const, reason: "service_not_bookable", slots: [] as Date[] };
  }
  const ctx = await loadScheduleContext();
  if (!ctx.biz.autoBookingEnabled) {
    // Still compute slots so staff can book from the dashboard; AI checks the flag separately.
  }
  const barber = await loadBarberContext(opts.barberId, opts.from, opts.to);
  const tz = ctx.biz.timezone || DEFAULT_TZ;
  let from = opts.from;
  let to = opts.to;
  const now = DateTime.now().setZone(tz);
  const maxEnd = now.plus({ days: ctx.biz.maxAdvanceDays }).endOf("day").toUTC().toJSDate();
  if (to > maxEnd) to = maxEnd;
  const slots = computeAvailableSlots({
    timezone: tz,
    from: DateTime.fromJSDate(from, { zone: "utc" }).setZone(tz),
    to: DateTime.fromJSDate(to, { zone: "utc" }).setZone(tz),
    slotIntervalMinutes: ctx.biz.slotIntervalMinutes,
    minNoticeMinutes: ctx.biz.minNoticeMinutes,
    extraBufferMinutes: ctx.biz.bookingBufferMinutes,
    allowSameDayBooking: ctx.biz.allowSameDayBooking,
    service: {
      durationMinutes: service.durationMinutes,
      bufferMinutes: service.bufferMinutes,
      bufferBeforeMinutes: service.bufferBeforeMinutes,
    },
    shopHours: ctx.shopHours,
    barberHours: barber.barberHours,
    specialHours: ctx.specialHours,
    holidays: ctx.holidays,
    breaks: barber.breaks,
    timeOff: barber.timeOff,
    blocked: barber.blocked,
    existing: barber.existing,
  });
  return { ok: true as const, reason: null, slots, durationMinutes: service.durationMinutes };
}

export type BookingInput = {
  customerId: string;
  serviceId: string;
  barberId: string;
  startsAt: Date;
  source: "WHATSAPP" | "DASHBOARD" | "MANUAL";
  notes?: string;
  conversationId?: string;
  createdBy?: string;
  idempotencyKey?: string;
  status?: "PENDING" | "CONFIRMED";
};

export type BookingResult =
  | { ok: true; appointment: typeof appointments.$inferSelect; created: boolean }
  | { ok: false; reason: string; appointment?: typeof appointments.$inferSelect };

export async function createAppointmentSafe(input: BookingInput): Promise<BookingResult> {
  const db = getDb();
  if (input.idempotencyKey) {
    const [existing] = await db
      .select()
      .from(appointments)
      .where(eq(appointments.idempotencyKey, input.idempotencyKey))
      .limit(1);
    if (existing) return { ok: true, appointment: existing, created: false };
  }

  const [service] = await db.select().from(services).where(eq(services.id, input.serviceId)).limit(1);
  if (!service) return { ok: false, reason: "unknown_service" };
  if (!service.durationMinutes) return { ok: false, reason: "duration_unconfirmed" };

  const ctx = await loadScheduleContext();
  const tz = ctx.biz.timezone || DEFAULT_TZ;
  const start = DateTime.fromJSDate(input.startsAt, { zone: "utc" }).setZone(tz);
  const end = start.plus({ minutes: service.durationMinutes });
  const rangeStart = start.minus({ days: 1 }).toUTC().toJSDate();
  const rangeEnd = end.plus({ days: 1 }).toUTC().toJSDate();

  const hoursOnly = await loadBarberContext(input.barberId, rangeStart, rangeEnd);
  const sqlc = getSql();
  try {
    const inserted = await sqlc.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`barber:${input.barberId}`}, 0))`;
      const existing = await tx<{ starts_at: Date; ends_at: Date }[]>`
        SELECT starts_at, ends_at FROM appointments
        WHERE barber_id = ${input.barberId}
          AND status IN ('PENDING','CONFIRMED')
          AND starts_at < ${end.toUTC().toISO()}
          AND ends_at > ${start.toUTC().toISO()}
      `;
      const valid = validateAppointmentWindow({
        start,
        durationMinutes: service.durationMinutes!,
        timezone: tz,
        shopHours: ctx.shopHours,
        barberHours: hoursOnly.barberHours,
        specialHours: ctx.specialHours,
        holidays: ctx.holidays,
        breaks: hoursOnly.breaks,
        timeOff: hoursOnly.timeOff,
        blocked: hoursOnly.blocked,
        existing: existing.map((t) => ({ start: t.starts_at, end: t.ends_at })),
        extraBufferMinutes: ctx.biz.bookingBufferMinutes,
        serviceBufferMinutes: service.bufferMinutes,
        serviceBufferBeforeMinutes: service.bufferBeforeMinutes,
        minNoticeMinutes: input.source === "WHATSAPP" ? ctx.biz.minNoticeMinutes : 0,
        allowSameDayBooking: input.source === "WHATSAPP" ? ctx.biz.allowSameDayBooking : true,
        maxAdvanceDays: ctx.biz.maxAdvanceDays,
      });
      if (!valid.ok) {
        throw Object.assign(new Error(valid.reason), { code: valid.reason });
      }
      const rows = await tx<Record<string, unknown>[]>`
        INSERT INTO appointments (
          customer_id, service_id, barber_id, starts_at, ends_at, timezone, status, source,
          notes, created_by, conversation_id, idempotency_key, updated_at
        ) VALUES (
          ${input.customerId}, ${input.serviceId}, ${input.barberId},
          ${start.toUTC().toISO()}, ${end.toUTC().toISO()}, ${tz},
          ${input.status ?? "CONFIRMED"}, ${input.source},
          ${input.notes ?? null}, ${input.createdBy ?? null}, ${input.conversationId ?? null},
          ${input.idempotencyKey ?? null}, now()
        )
        RETURNING *
      `;
      return rows[0];
    });
    return { ok: true, appointment: mapAppointment(inserted), created: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("appointments_no_overlap") || msg.includes("overlap") || msg.includes("23P01")) {
      log.warn("booking_overlap_rejected", { barberId: input.barberId });
      return { ok: false, reason: "overlap" };
    }
    if (msg.includes("appointments_idempotency")) {
      const [existing] = await db
        .select()
        .from(appointments)
        .where(eq(appointments.idempotencyKey, input.idempotencyKey ?? ""))
        .limit(1);
      if (existing) return { ok: true, appointment: existing, created: false };
    }
    if ((err as { code?: string }).code && ["shop_closed", "barber_unavailable", "outside_hours", "overlap", "too_soon", "same_day_disabled", "too_far"].includes((err as { code: string }).code)) {
      return { ok: false, reason: (err as { code: string }).code };
    }
    log.error("booking_failed", { error: msg });
    return { ok: false, reason: "booking_failed" };
  }
}

function mapAppointment(row: Record<string, unknown>): typeof appointments.$inferSelect {
  return {
    id: String(row.id),
    customerId: String(row.customer_id),
    serviceId: String(row.service_id),
    barberId: String(row.barber_id),
    startsAt: new Date(row.starts_at as string),
    endsAt: new Date(row.ends_at as string),
    timezone: String(row.timezone),
    status: String(row.status),
    source: String(row.source),
    notes: (row.notes as string) ?? null,
    cancellationNote: (row.cancellation_note as string) ?? null,
    createdBy: (row.created_by as string) ?? null,
    conversationId: (row.conversation_id as string) ?? null,
    idempotencyKey: (row.idempotency_key as string) ?? null,
    createdAt: new Date(row.created_at as string),
    updatedAt: new Date(row.updated_at as string),
  };
}

export async function rescheduleAppointmentSafe(opts: {
  appointmentId: string;
  startsAt: Date;
  barberId?: string;
  serviceId?: string;
  actorUserId?: string;
}): Promise<BookingResult> {
  const db = getDb();
  const [current] = await db.select().from(appointments).where(eq(appointments.id, opts.appointmentId)).limit(1);
  if (!current) return { ok: false, reason: "not_found" };
  if (!ACTIVE.includes(current.status as (typeof ACTIVE)[number])) {
    return { ok: false, reason: "not_active" };
  }
  const serviceId = opts.serviceId ?? current.serviceId;
  const barberId = opts.barberId ?? current.barberId;
  const [service] = await db.select().from(services).where(eq(services.id, serviceId)).limit(1);
  if (!service?.durationMinutes) return { ok: false, reason: "duration_unconfirmed" };
  const ctx = await loadScheduleContext();
  const tz = ctx.biz.timezone || DEFAULT_TZ;
  const start = DateTime.fromJSDate(opts.startsAt, { zone: "utc" }).setZone(tz);
  const end = start.plus({ minutes: service.durationMinutes });
  const hoursOnly = await loadBarberContext(
    barberId,
    start.minus({ days: 1 }).toUTC().toJSDate(),
    end.plus({ days: 1 }).toUTC().toJSDate(),
    current.id,
  );
  const sqlc = getSql();
  try {
    const updated = await sqlc.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`barber:${barberId}`}, 0))`;
      const existing = await tx<{ starts_at: Date; ends_at: Date }[]>`
        SELECT starts_at, ends_at FROM appointments
        WHERE barber_id = ${barberId}
          AND status IN ('PENDING','CONFIRMED')
          AND id <> ${current.id}
          AND starts_at < ${end.toUTC().toISO()}
          AND ends_at > ${start.toUTC().toISO()}
      `;
      const valid = validateAppointmentWindow({
        start,
        durationMinutes: service.durationMinutes!,
        timezone: tz,
        shopHours: ctx.shopHours,
        barberHours: hoursOnly.barberHours,
        specialHours: ctx.specialHours,
        holidays: ctx.holidays,
        breaks: hoursOnly.breaks,
        timeOff: hoursOnly.timeOff,
        blocked: hoursOnly.blocked,
        existing: existing.map((t) => ({ start: t.starts_at, end: t.ends_at })),
        extraBufferMinutes: ctx.biz.bookingBufferMinutes,
        serviceBufferMinutes: service.bufferMinutes,
        serviceBufferBeforeMinutes: service.bufferBeforeMinutes,
        minNoticeMinutes: ctx.biz.minNoticeMinutes,
        allowSameDayBooking: ctx.biz.allowSameDayBooking,
        maxAdvanceDays: ctx.biz.maxAdvanceDays,
      });
      if (!valid.ok) throw Object.assign(new Error(valid.reason), { code: valid.reason });
      const rows = await tx<Record<string, unknown>[]>`
        UPDATE appointments SET
          service_id = ${serviceId},
          barber_id = ${barberId},
          starts_at = ${start.toUTC().toISO()},
          ends_at = ${end.toUTC().toISO()},
          updated_at = now()
        WHERE id = ${current.id} AND status IN ('PENDING','CONFIRMED')
        RETURNING *
      `;
      if (!rows[0]) throw Object.assign(new Error("not_active"), { code: "not_active" });
      return rows[0];
    });
    return { ok: true, appointment: mapAppointment(updated), created: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes("appointments_no_overlap") || msg.includes("23P01")) return { ok: false, reason: "overlap" };
    if ((err as { code?: string }).code) return { ok: false, reason: (err as { code: string }).code };
    log.error("reschedule_failed", { error: msg, appointmentId: opts.appointmentId });
    return { ok: false, reason: "reschedule_failed" };
  }
}

export async function cancelAppointmentSafe(opts: {
  appointmentId: string;
  note?: string;
  actorUserId?: string;
  viaWhatsapp?: boolean;
}): Promise<BookingResult> {
  const db = getDb();
  const [current] = await db.select().from(appointments).where(eq(appointments.id, opts.appointmentId)).limit(1);
  if (!current) return { ok: false, reason: "not_found" };
  const [biz] = await db.select().from(businessSettings).limit(1);
  if (opts.viaWhatsapp) {
    if (biz && !biz.allowCancelWhatsapp) return { ok: false, reason: "cancel_disabled" };
    if (biz && !biz.autoCancelEnabled && !biz.allowCancelWhatsapp) return { ok: false, reason: "cancel_disabled" };
    const cutoff = biz?.cancellationCutoffMinutes ?? 0;
    if (cutoff > 0 && current.startsAt.getTime() - Date.now() < cutoff * 60_000) {
      return { ok: false, reason: "cancellation_cutoff" };
    }
  }
  const sqlc = getSql();
  const rows = await sqlc.begin(async (tx) => {
    const current = await tx<Record<string, unknown>[]>`
      SELECT * FROM appointments WHERE id = ${opts.appointmentId} FOR UPDATE
    `;
    if (!current[0]) return null;
    if (!["PENDING", "CONFIRMED"].includes(String(current[0].status))) {
      return current[0];
    }
    const updated = await tx<Record<string, unknown>[]>`
      UPDATE appointments
      SET status = 'CANCELLED',
          cancellation_note = ${opts.note ?? null},
          updated_at = now()
      WHERE id = ${opts.appointmentId}
      RETURNING *
    `;
    await tx`
      UPDATE notification_jobs
      SET status = 'SKIPPED'
      WHERE appointment_id = ${opts.appointmentId} AND status = 'PENDING'
    `;
    return updated[0];
  });
  if (!rows) return { ok: false, reason: "not_found" };
  const appointment = mapAppointment(rows);
  if (appointment.status !== "CANCELLED") return { ok: false, reason: "not_active", appointment };
  return { ok: true, appointment, created: false };
}

export async function updateAppointmentStatus(id: string, status: "COMPLETED" | "NO_SHOW" | "CONFIRMED" | "PENDING") {
  const db = getDb();
  const [row] = await db
    .update(appointments)
    .set({ status, updatedAt: new Date() })
    .where(eq(appointments.id, id))
    .returning();
  return row ?? null;
}
