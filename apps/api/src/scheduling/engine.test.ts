import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { computeAvailableSlots, validateAppointmentWindow } from "./engine.js";

const hours = [
  { weekday: 1, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
  { weekday: 2, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
  { weekday: 3, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
  { weekday: 4, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
  { weekday: 5, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
  { weekday: 6, closed: false, opensAt: "10:00:00", closesAt: "19:00:00" },
  { weekday: 7, closed: true, opensAt: null, closesAt: null },
];

const monday = DateTime.fromISO("2026-08-31T00:00:00", { zone: "America/Los_Angeles" });

describe("computeAvailableSlots", () => {
  it("does not offer Sunday", () => {
    const sunday = DateTime.fromISO("2026-08-30T00:00:00", { zone: "America/Los_Angeles" });
    const slots = computeAvailableSlots({
      from: sunday,
      to: sunday.endOf("day"),
      slotIntervalMinutes: 30,
      minNoticeMinutes: 0,
      service: { durationMinutes: 45, bufferMinutes: 0 },
      shopHours: hours,
      barberHours: hours,
      specialHours: [],
      holidays: [],
      breaks: [],
      timeOff: [],
      blocked: [],
      existing: [],
    });
    expect(slots).toHaveLength(0);
  });

  it("does not allow a service to cross closing time", () => {
    const start = monday.set({ hour: 18, minute: 30 });
    const valid = validateAppointmentWindow({
      start,
      durationMinutes: 45,
      shopHours: hours,
      barberHours: hours,
      specialHours: [],
      holidays: [],
      breaks: [],
      timeOff: [],
      blocked: [],
      existing: [],
    });
    expect(valid.ok).toBe(false);
  });

  it("rejects overlap with an existing appointment", () => {
    const start = monday.set({ hour: 14, minute: 0 });
    const existingStart = start.toUTC().toJSDate();
    const existingEnd = start.plus({ minutes: 45 }).toUTC().toJSDate();
    const valid = validateAppointmentWindow({
      start,
      durationMinutes: 45,
      shopHours: hours,
      barberHours: hours,
      specialHours: [],
      holidays: [],
      breaks: [],
      timeOff: [],
      blocked: [],
      existing: [{ start: existingStart, end: existingEnd }],
    });
    expect(valid.ok).toBe(false);
    if (!valid.ok) expect(valid.reason).toBe("overlap");
  });

  it("offers weekday slots inside hours", () => {
    const slots = computeAvailableSlots({
      from: monday.set({ hour: 9 }),
      to: monday.endOf("day"),
      slotIntervalMinutes: 30,
      minNoticeMinutes: 0,
      service: { durationMinutes: 45, bufferMinutes: 0 },
      shopHours: hours,
      barberHours: hours,
      specialHours: [],
      holidays: [],
      breaks: [],
      timeOff: [],
      blocked: [],
      existing: [],
    });
    expect(slots.length).toBeGreaterThan(0);
    const last = DateTime.fromJSDate(slots[slots.length - 1], { zone: "utc" }).setZone("America/Los_Angeles");
    expect(last.plus({ minutes: 45 }).hour).toBeLessThanOrEqual(19);
  });
});
