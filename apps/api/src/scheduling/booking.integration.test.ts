import { DateTime } from "luxon";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../config.js";
import { closeDb, getDb, getSql } from "../db/client.js";
import { migrate } from "../db/migrate.js";
import { seedProductionBaseline } from "../db/seed.js";
import { barbers, customers, processedProviderEvents, services } from "../db/schema.js";
import { cancelAppointmentSafe, createAppointmentSafe } from "./booking.js";

const run = Boolean(process.env.DATABASE_URL);

describe.skipIf(!run)("appointment integration", () => {
  let customerId = "";
  let serviceId = "";
  let barberId = "";

  beforeAll(async () => {
    loadConfig();
    await migrate();
    await seedProductionBaseline();
    const db = getDb();
    const [barber] = await db.select().from(barbers).limit(1);
    const [service] = await db
      .insert(services)
      .values({
        slug: `test-cut-${Date.now()}`,
        nameEn: "Test cut",
        namePt: "Corte teste",
        durationMinutes: 45,
        durationStatus: "VERIFIED",
        bookable: true,
        enabled: true,
      })
      .returning();
    const [cust] = await db
      .insert(customers)
      .values({
        waJid: `test-overlap-${Date.now()}@s.whatsapp.net`,
        phone: "+15550009999",
        displayName: "Overlap Test",
        isSynthetic: true,
      })
      .returning();
    customerId = cust.id;
    serviceId = service.id;
    barberId = barber.id;
  });

  afterAll(async () => {
    await closeDb();
  });

  async function clearSlot(start: Date) {
    const endIso = new Date(start.getTime() + 45 * 60_000).toISOString();
    await getSql()`
      DELETE FROM appointments
      WHERE barber_id = ${barberId}
        AND starts_at < ${endIso}
        AND ends_at > ${start.toISOString()}
    `;
  }

  it("prevents double booking the same barber and slot", async () => {
    const start = DateTime.fromObject({ year: 2026, month: 9, day: 8, hour: 14, minute: 0 }, { zone: "America/Los_Angeles" }).toUTC().toJSDate();
    await clearSlot(start);

    const [a, b] = await Promise.all([
      createAppointmentSafe({
        customerId,
        serviceId,
        barberId,
        startsAt: start,
        source: "DASHBOARD",
        idempotencyKey: `t-a-${Date.now()}`,
      }),
      createAppointmentSafe({
        customerId,
        serviceId,
        barberId,
        startsAt: start,
        source: "DASHBOARD",
        idempotencyKey: `t-b-${Date.now()}`,
      }),
    ]);
    const wins = [a, b].filter((r) => r.ok);
    const losses = [a, b].filter((r) => !r.ok);
    expect(wins).toHaveLength(1);
    expect(losses).toHaveLength(1);
    expect(losses[0].ok).toBe(false);
    if (!losses[0].ok) expect(losses[0].reason).toBe("overlap");
  });

  it("cancels without leaving an active booking", async () => {
    const start = DateTime.fromObject({ year: 2026, month: 9, day: 8, hour: 16, minute: 0 }, { zone: "America/Los_Angeles" }).toUTC().toJSDate();
    await clearSlot(start);
    const created = await createAppointmentSafe({
      customerId,
      serviceId,
      barberId,
      startsAt: start,
      source: "DASHBOARD",
      idempotencyKey: `t-c-${Date.now()}`,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const cancelled = await cancelAppointmentSafe({ appointmentId: created.appointment.id });
    expect(cancelled.ok).toBe(true);
    const again = await createAppointmentSafe({
      customerId,
      serviceId,
      barberId,
      startsAt: start,
      source: "DASHBOARD",
      idempotencyKey: `t-d-${Date.now()}`,
    });
    expect(again.ok).toBe(true);
  });

  it("is idempotent on the same tool key", async () => {
    const start = DateTime.fromObject({ year: 2026, month: 9, day: 9, hour: 11, minute: 0 }, { zone: "America/Los_Angeles" }).toUTC().toJSDate();
    await clearSlot(start);
    const key = `idem-${Date.now()}`;
    const first = await createAppointmentSafe({ customerId, serviceId, barberId, startsAt: start, source: "WHATSAPP", idempotencyKey: key });
    const second = await createAppointmentSafe({ customerId, serviceId, barberId, startsAt: start, source: "WHATSAPP", idempotencyKey: key });
    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(first.appointment.id).toBe(second.appointment.id);
      expect(second.created).toBe(false);
    }
  });
});

describe.skipIf(!run)("webhook idempotency storage", () => {
  beforeAll(async () => {
    loadConfig();
    await migrate();
  });
  afterAll(async () => {
    await closeDb();
  });
  it("stores a processed event id only once", async () => {
    const db = getDb();
    const eventId = `evt-${Date.now()}`;
    await db.insert(processedProviderEvents).values({ provider: "test", eventId, eventType: "MESSAGE" });
    await expect(db.insert(processedProviderEvents).values({ provider: "test", eventId, eventType: "MESSAGE" })).rejects.toThrow();
  });
});
