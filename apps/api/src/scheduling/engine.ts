import { DateTime } from "luxon";
import { DEFAULT_TZ, zoneToUtc } from "../lib/datetime.js";

export type HoursRow = {
  weekday: number;
  closed: boolean;
  opensAt: string | null;
  closesAt: string | null;
};

export type Interval = { start: DateTime; end: DateTime };

export type BusyBlock = { start: Date; end: Date };

export type ServiceTiming = {
  durationMinutes: number;
  bufferMinutes: number;
  bufferBeforeMinutes?: number;
};

export type AvailabilityInput = {
  timezone?: string;
  from: DateTime;
  to: DateTime;
  slotIntervalMinutes: number;
  minNoticeMinutes: number;
  extraBufferMinutes?: number;
  service: ServiceTiming;
  shopHours: HoursRow[];
  barberHours: HoursRow[];
  specialHours: Array<{ date: string; closed: boolean; opensAt: string | null; closesAt: string | null }>;
  holidays: Array<{ date: string; closed: boolean }>;
  breaks: Array<{ weekday: number | null; startsAt: string; endsAt: string }>;
  timeOff: BusyBlock[];
  blocked: BusyBlock[];
  existing: BusyBlock[];
  allowSameDayBooking?: boolean;
};

function parseTimeOn(day: DateTime, hhmm: string): DateTime {
  const [h, m] = hhmm.slice(0, 8).split(":");
  return day.set({ hour: Number(h), minute: Number(m), second: 0, millisecond: 0 });
}

function hoursFor(rows: HoursRow[], weekday: number): HoursRow | undefined {
  return rows.find((r) => Number(r.weekday) === weekday);
}

export function shopOpenInterval(
  day: DateTime,
  shopHours: HoursRow[],
  specialHours: AvailabilityInput["specialHours"],
  holidays: AvailabilityInput["holidays"],
): Interval | null {
  const iso = day.toISODate();
  if (!iso) return null;
  const holiday = holidays.find((h) => h.date === iso);
  if (holiday?.closed) return null;
  const special = specialHours.find((s) => s.date === iso);
  if (special) {
    if (special.closed || !special.opensAt || !special.closesAt) return null;
    return { start: parseTimeOn(day, special.opensAt), end: parseTimeOn(day, special.closesAt) };
  }
  const hours = hoursFor(shopHours, day.weekday);
  if (!hours || hours.closed || !hours.opensAt || !hours.closesAt) return null;
  return { start: parseTimeOn(day, hours.opensAt), end: parseTimeOn(day, hours.closesAt) };
}

export function barberOpenInterval(day: DateTime, barberHours: HoursRow[], shop: Interval | null): Interval | null {
  if (!shop) return null;
  const hours = hoursFor(barberHours, day.weekday);
  if (!hours) return shop;
  if (hours.closed || !hours.opensAt || !hours.closesAt) return null;
  const start = DateTime.max(shop.start, parseTimeOn(day, hours.opensAt));
  const end = DateTime.min(shop.end, parseTimeOn(day, hours.closesAt));
  if (end <= start) return null;
  return { start, end };
}

export function overlaps(a: Interval, b: Interval): boolean {
  return a.start < b.end && b.start < a.end;
}

function toInterval(block: BusyBlock, tz: string): Interval {
  return {
    start: DateTime.fromJSDate(block.start, { zone: "utc" }).setZone(tz),
    end: DateTime.fromJSDate(block.end, { zone: "utc" }).setZone(tz),
  };
}

export function slotFits(slot: Interval, busy: Interval[]): boolean {
  return !busy.some((b) => overlaps(slot, b));
}

/**
 * Returns valid UTC start instants for a service on a barber.
 * A slot is valid only if the full service duration (plus buffers) stays inside working hours
 * and does not overlap existing appointments, breaks, time off, or blocked ranges.
 */
export function computeAvailableSlots(input: AvailabilityInput): Date[] {
  const tz = input.timezone ?? DEFAULT_TZ;
  const duration = input.service.durationMinutes;
  const padAfter = (input.service.bufferMinutes ?? 0) + (input.extraBufferMinutes ?? 0);
  const padBefore = (input.service.bufferBeforeMinutes ?? 0) + (input.extraBufferMinutes ?? 0);
  const interval = Math.max(5, input.slotIntervalMinutes);
  let minStart = DateTime.max(input.from, DateTime.now().setZone(tz).plus({ minutes: input.minNoticeMinutes }));
  if (input.allowSameDayBooking === false) {
    const tomorrow = DateTime.now().setZone(tz).plus({ days: 1 }).startOf("day");
    minStart = DateTime.max(minStart, tomorrow);
  }
  const busy: Interval[] = [
    ...input.existing,
    ...input.timeOff,
    ...input.blocked,
  ].map((b) => toInterval(b, tz));

  const slots: Date[] = [];
  let day = input.from.setZone(tz).startOf("day");
  const lastDay = input.to.setZone(tz).endOf("day");

  while (day <= lastDay) {
    const shop = shopOpenInterval(day, input.shopHours, input.specialHours, input.holidays);
    const open = barberOpenInterval(day, input.barberHours, shop);
    if (open) {
      const dayBreaks: Interval[] = input.breaks
        .filter((br) => br.weekday === null || Number(br.weekday) === day.weekday)
        .map((br) => ({ start: parseTimeOn(day, br.startsAt), end: parseTimeOn(day, br.endsAt) }));
      const occupied = [...busy, ...dayBreaks];
      let cursor = open.start;
      if (cursor.minute % interval !== 0) {
        cursor = cursor.plus({ minutes: interval - (cursor.minute % interval) }).set({ second: 0, millisecond: 0 });
      }
      while (cursor.plus({ minutes: duration }) <= open.end) {
        const start = cursor;
        const end = cursor.plus({ minutes: duration });
        const padded: Interval = {
          start: start.minus({ minutes: padBefore }),
          end: end.plus({ minutes: padAfter }),
        };
        const service: Interval = { start, end };
        if (start >= minStart && slotFits(service, occupied) && slotFits(padded, occupied) && end <= open.end) {
          slots.push(zoneToUtc(start));
        }
        cursor = cursor.plus({ minutes: interval });
      }
    }
    day = day.plus({ days: 1 });
  }
  return slots;
}

export function validateAppointmentWindow(input: {
  start: DateTime;
  durationMinutes: number;
  timezone?: string;
  shopHours: HoursRow[];
  barberHours: HoursRow[];
  specialHours: AvailabilityInput["specialHours"];
  holidays: AvailabilityInput["holidays"];
  breaks: AvailabilityInput["breaks"];
  timeOff: BusyBlock[];
  blocked: BusyBlock[];
  existing: BusyBlock[];
  extraBufferMinutes?: number;
  serviceBufferMinutes?: number;
  serviceBufferBeforeMinutes?: number;
  minNoticeMinutes?: number;
  allowSameDayBooking?: boolean;
  maxAdvanceDays?: number;
}): { ok: true; end: DateTime } | { ok: false; reason: string } {
  const tz = input.timezone ?? DEFAULT_TZ;
  const start = input.start.setZone(tz);
  const now = DateTime.now().setZone(tz);
  if (input.minNoticeMinutes && start < now.plus({ minutes: input.minNoticeMinutes })) {
    return { ok: false, reason: "too_soon" };
  }
  if (input.allowSameDayBooking === false && start.hasSame(now, "day")) {
    return { ok: false, reason: "same_day_disabled" };
  }
  if (input.maxAdvanceDays && start > now.plus({ days: input.maxAdvanceDays }).endOf("day")) {
    return { ok: false, reason: "too_far" };
  }
  const end = start.plus({ minutes: input.durationMinutes });
  const day = start.startOf("day");
  const shop = shopOpenInterval(day, input.shopHours, input.specialHours, input.holidays);
  if (!shop) return { ok: false, reason: "shop_closed" };
  const open = barberOpenInterval(day, input.barberHours, shop);
  if (!open) return { ok: false, reason: "barber_unavailable" };
  if (start < open.start || end > open.end) return { ok: false, reason: "outside_hours" };
  const padAfter = (input.serviceBufferMinutes ?? 0) + (input.extraBufferMinutes ?? 0);
  const padBefore = (input.serviceBufferBeforeMinutes ?? 0) + (input.extraBufferMinutes ?? 0);
  const service: Interval = { start, end };
  const padded: Interval = { start: start.minus({ minutes: padBefore }), end: end.plus({ minutes: padAfter }) };
  const breaks = input.breaks
    .filter((br) => br.weekday === null || Number(br.weekday) === day.weekday)
    .map((br) => ({ start: parseTimeOn(day, br.startsAt), end: parseTimeOn(day, br.endsAt) }));
  const busy = [...input.existing, ...input.timeOff, ...input.blocked].map((b) => toInterval(b, tz));
  if (!slotFits(service, [...busy, ...breaks]) || !slotFits(padded, busy)) {
    return { ok: false, reason: "overlap" };
  }
  return { ok: true, end };
}
