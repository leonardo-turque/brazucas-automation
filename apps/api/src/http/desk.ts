import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, gte, ilike, isNull, lte, or, sql } from "drizzle-orm";
import { DateTime } from "luxon";
import { getDb, getSql } from "../db/client.js";
import {
  aiEvents,
  aiSettings,
  appointments,
  auditLogs,
  barberBreaks,
  barbers,
  businessHours,
  businessSettings,
  conversations,
  customers,
  knowledgeEntries,
  messages,
  services,
  specialHours,
  toolInvocations,
  users,
  whatsappInstances,
} from "../db/schema.js";
import { DEFAULT_TZ } from "../lib/datetime.js";
import { hashPassword, verifyPassword } from "../lib/crypto.js";
import { computeReadiness } from "../readiness/index.js";
import { listNotifications, markAllNotificationsRead, markNotificationRead, unreadCount } from "../ops/notifications.js";
import { audit } from "../audit/log.js";
import { recordAiEvent } from "../ops/ai-events.js";
import { notifyOwner } from "../ops/notifications.js";

function dayBounds(tz: string, at = DateTime.now()) {
  const start = at.setZone(tz).startOf("day");
  return {
    start: start.toUTC().toJSDate(),
    end: start.plus({ days: 1 }).toUTC().toJSDate(),
    label: start.toFormat("cccc, LLLL d"),
    iso: start.toISODate() ?? "",
    hour: start.hour,
    weekday: start.weekday,
  };
}

function greeting(tz: string) {
  const hour = DateTime.now().setZone(tz).hour;
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function ownerReadiness(ready: Awaited<ReturnType<typeof computeReadiness>>) {
  return {
    autoBookingReady: ready.autoBookingReady,
    autoRepliesReady: ready.autoRepliesReady,
    items: ready.items.map((i) => {
      if (i.id === "ai_configured") {
        return {
          id: i.id,
          label: "AI receptionist",
          ok: i.ok,
          detail: i.ok
            ? "Ready"
            : i.detail.includes("Turned off")
              ? "Turn on the receptionist in Settings → Automation"
              : "We'll finish assistant setup on the server",
        };
      }
      return { id: i.id, label: i.label, ok: i.ok, detail: i.detail };
    }),
  };
}

function parseRange(q: { range?: string; from?: string; to?: string }, tz: string) {
  const now = DateTime.now().setZone(tz);
  if (q.from && q.to) {
    return {
      from: DateTime.fromISO(q.from, { zone: tz }).startOf("day").toUTC().toJSDate(),
      to: DateTime.fromISO(q.to, { zone: tz }).endOf("day").toUTC().toJSDate(),
    };
  }
  const days = q.range === "90d" ? 90 : q.range === "7d" ? 7 : 30;
  return {
    from: now.minus({ days: days - 1 }).startOf("day").toUTC().toJSDate(),
    to: now.endOf("day").toUTC().toJSDate(),
  };
}

const TOOL_LABELS: Record<string, string> = {
  get_business_information: "Looked up shop information",
  get_services: "Checked the service list",
  get_service_details: "Looked up a service",
  get_barbers: "Checked who is working",
  get_opening_hours: "Checked opening hours",
  get_available_slots: "Checked availability",
  create_appointment: "Created an appointment",
  reschedule_appointment: "Rescheduled an appointment",
  cancel_appointment: "Cancelled an appointment",
  get_customer_appointments: "Looked up this customer's appointments",
  get_customer_profile: "Opened the customer profile",
  update_customer_profile: "Updated customer details",
  search_knowledge: "Searched business knowledge",
  request_human_assistance: "Asked the shop to take over",
};

export async function registerDeskRoutes(app: FastifyInstance) {
  app.get("/api/search", async (req) => {
    const q = String((req.query as { q?: string }).q ?? "").trim();
    if (q.length < 2) return { customers: [], appointments: [], conversations: [] };
    const db = getDb();
    const like = `%${q}%`;
    const cust = await db
      .select()
      .from(customers)
      .where(or(ilike(customers.phone, like), ilike(customers.displayName, like), ilike(customers.preferredName, like)))
      .limit(8);
    const conv = await db
      .select({ conversation: conversations, customer: customers })
      .from(conversations)
      .innerJoin(customers, eq(customers.id, conversations.customerId))
      .where(or(ilike(customers.phone, like), ilike(customers.displayName, like), ilike(conversations.lastMessagePreview, like)))
      .limit(8);
    const appts = await db
      .select({ appointment: appointments, customer: customers, service: services })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .innerJoin(services, eq(services.id, appointments.serviceId))
      .where(or(ilike(customers.phone, like), ilike(customers.displayName, like), ilike(services.nameEn, like)))
      .orderBy(desc(appointments.startsAt))
      .limit(8);
    return {
      customers: cust,
      conversations: conv.map((r) => ({ ...r.conversation, customer: r.customer })),
      appointments: appts.map((r) => ({ ...r.appointment, customer: r.customer, service: r.service })),
    };
  });

  app.get("/api/notifications", async () => {
    const items = await listNotifications(40);
    return { items, unread: await unreadCount() };
  });
  app.post("/api/notifications/read-all", async () => {
    await markAllNotificationsRead();
    return { ok: true };
  });
  app.post("/api/notifications/:id/read", async (req) => {
    await markNotificationRead((req.params as { id: string }).id);
    return { ok: true };
  });

  app.get("/api/desk/overview", async () => {
    const db = getDb();
    const sqlc = getSql();
    const [biz] = await db.select().from(businessSettings).limit(1);
    const tz = biz?.timezone || DEFAULT_TZ;
    const today = dayBounds(tz);
    const weekAgo = DateTime.now().setZone(tz).minus({ days: 6 }).startOf("day").toUTC().toJSDate();

    const todayAppts = await db
      .select({
        appointment: appointments,
        customer: customers,
        service: services,
        barber: barbers,
      })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .innerJoin(services, eq(services.id, appointments.serviceId))
      .innerJoin(barbers, eq(barbers.id, appointments.barberId))
      .where(and(gte(appointments.startsAt, today.start), lte(appointments.startsAt, today.end)))
      .orderBy(appointments.startsAt);

    const unreadRows = await db.select({ c: sql<number>`coalesce(sum(unread_count),0)` }).from(conversations);
    const newCustomers = await db.select().from(customers).where(gte(customers.firstContactAt, today.start));
    const convosToday = await db.select().from(conversations).where(gte(conversations.lastMessageAt, today.start));
    const handoffs = convosToday.filter((c) => c.state !== "AI_ACTIVE").length;
    const aiHandled = convosToday.filter((c) => c.state === "AI_ACTIVE").length;
    const waBookings = todayAppts.filter((a) => a.appointment.source === "WHATSAPP" && a.appointment.status !== "CANCELLED");
    const cancelled = todayAppts.filter((a) => a.appointment.status === "CANCELLED").length;

    const [aiStats] = await sqlc<{
      ai_msgs: number;
      avg_latency: number | null;
      en: number;
      pt: number;
    }[]>`
      SELECT
        count(*) FILTER (WHERE ai_generated) as ai_msgs,
        avg(latency_ms) FILTER (WHERE ai_generated AND latency_ms IS NOT NULL) as avg_latency,
        count(*) FILTER (WHERE direction = 'INBOUND') as inbound
      FROM messages
      WHERE created_at >= ${today.start.toISOString()}
    `;
    void aiStats;

    const lang = await sqlc<{ language: string | null; c: number }[]>`
      SELECT language, count(*)::int as c
      FROM conversations
      WHERE last_message_at >= ${today.start.toISOString()}
      GROUP BY language
    `;

    const chartAppts = await sqlc<{ day: string; c: number }[]>`
      SELECT to_char(starts_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') as day, count(*)::int as c
      FROM appointments
      WHERE starts_at >= ${weekAgo.toISOString()}
      GROUP BY 1 ORDER BY 1
    `;
    const chartConvos = await sqlc<{ day: string; c: number }[]>`
      SELECT to_char(created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') as day, count(*)::int as c
      FROM conversations
      WHERE created_at >= ${weekAgo.toISOString()}
      GROUP BY 1 ORDER BY 1
    `;
    const chartLang = await sqlc<{ day: string; en: number; pt: number }[]>`
      SELECT to_char(created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') as day,
        count(*) FILTER (WHERE language = 'en')::int as en,
        count(*) FILTER (WHERE language = 'pt')::int as pt
      FROM conversations
      WHERE created_at >= ${weekAgo.toISOString()}
      GROUP BY 1 ORDER BY 1
    `;

    const events = await db.select().from(aiEvents).where(gte(aiEvents.createdAt, today.start));
    const bookingsFromEvents = events.filter((e) => e.type === "appointment_created").length;
    const handoffEvents = events.filter((e) => e.type === "handoff_requested").length;
    const convCount = Math.max(convosToday.length, 1);
    const coverage = Math.round((aiHandled / convCount) * 100);
    const handoffRate = Math.round((handoffs / convCount) * 100);
    const intent = events.filter((e) => e.type === "booking_intent_detected").length;
    const conversion = intent > 0 ? Math.round((bookingsFromEvents / intent) * 100) : waBookings.length ? 100 : 0;

    const latency = await sqlc<{ avg: number | null }[]>`
      SELECT avg(latency_ms)::float as avg FROM messages
      WHERE ai_generated AND latency_ms IS NOT NULL AND created_at >= ${today.start.toISOString()}
    `;

    const ready = ownerReadiness(await computeReadiness());
    const setupDone = ready.items.every((i) => i.ok);

    return {
      greeting: greeting(tz),
      dateLabel: DateTime.now().setZone(tz).toFormat("cccc, LLLL d"),
      timezone: tz,
      metrics: {
        appointmentsToday: todayAppts.filter((a) => ["PENDING", "CONFIRMED", "COMPLETED"].includes(a.appointment.status)).length,
        customersToday: new Set(todayAppts.map((a) => a.customer.id)).size,
        newCustomers: newCustomers.length,
        unreadConversations: Number(unreadRows[0]?.c ?? 0),
        aiConversations: aiHandled,
        humanTakeovers: handoffs,
        bookingsFromWhatsapp: waBookings.length,
        cancellations: cancelled,
      },
      ai: {
        handledShare: coverage,
        handoffShare: handoffRate,
        conversations: convosToday.length,
        bookings: bookingsFromEvents || waBookings.length,
        conversion,
        avgResponseMs: latency[0]?.avg ? Math.round(latency[0].avg) : null,
        languages: lang.map((l) => ({ language: l.language ?? "en", count: l.c })),
        coverage,
      },
      timeline: todayAppts.map((r) => ({
        id: r.appointment.id,
        startsAt: r.appointment.startsAt,
        endsAt: r.appointment.endsAt,
        status: r.appointment.status,
        customer: { id: r.customer.id, name: r.customer.preferredName || r.customer.displayName, phone: r.customer.phone },
        service: { id: r.service.id, name: r.service.nameEn },
        barber: { id: r.barber.id, name: r.barber.displayName },
        conversationId: r.appointment.conversationId,
      })),
      charts: {
        appointments: chartAppts,
        conversations: chartConvos,
        languages: chartLang,
      },
      readiness: setupDone ? null : ready,
    };
  });

  app.get("/api/analytics/report", async (req) => {
    const db = getDb();
    const sqlc = getSql();
    const [biz] = await db.select().from(businessSettings).limit(1);
    const tz = biz?.timezone || DEFAULT_TZ;
    const range = parseRange(req.query as { range?: string; from?: string; to?: string }, tz);
    const appts = await db
      .select({ appointment: appointments, service: services, barber: barbers })
      .from(appointments)
      .innerJoin(services, eq(services.id, appointments.serviceId))
      .innerJoin(barbers, eq(barbers.id, appointments.barberId))
      .where(and(gte(appointments.startsAt, range.from), lte(appointments.startsAt, range.to)));

    const byStatus: Record<string, number> = {};
    const byService: Record<string, number> = {};
    const byBarber: Record<string, number> = {};
    const byWeekday: Record<string, number> = {};
    const byHour: Record<string, number> = {};
    for (const row of appts) {
      byStatus[row.appointment.status] = (byStatus[row.appointment.status] ?? 0) + 1;
      byService[row.service.nameEn] = (byService[row.service.nameEn] ?? 0) + 1;
      byBarber[row.barber.displayName] = (byBarber[row.barber.displayName] ?? 0) + 1;
      const dt = DateTime.fromJSDate(row.appointment.startsAt, { zone: "utc" }).setZone(tz);
      const wd = dt.toFormat("ccc");
      const hr = String(dt.hour).padStart(2, "0");
      byWeekday[wd] = (byWeekday[wd] ?? 0) + 1;
      byHour[hr] = (byHour[hr] ?? 0) + 1;
    }

    const overTime = await sqlc<{ day: string; c: number }[]>`
      SELECT to_char(starts_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') as day, count(*)::int as c
      FROM appointments
      WHERE starts_at >= ${range.from.toISOString()} AND starts_at <= ${range.to.toISOString()}
      GROUP BY 1 ORDER BY 1
    `;
    const convos = await sqlc<{ c: number }[]>`SELECT count(*)::int as c FROM conversations WHERE created_at >= ${range.from.toISOString()} AND created_at <= ${range.to.toISOString()}`;
    const inbound = await sqlc<{ c: number }[]>`SELECT count(*)::int as c FROM messages WHERE direction = 'INBOUND' AND created_at >= ${range.from.toISOString()} AND created_at <= ${range.to.toISOString()}`;
    const outbound = await sqlc<{ c: number }[]>`SELECT count(*)::int as c FROM messages WHERE direction = 'OUTBOUND' AND created_at >= ${range.from.toISOString()} AND created_at <= ${range.to.toISOString()}`;
    const newContacts = await sqlc<{ c: number }[]>`SELECT count(*)::int as c FROM customers WHERE first_contact_at >= ${range.from.toISOString()} AND first_contact_at <= ${range.to.toISOString()}`;
    const returning = await sqlc<{ c: number }[]>`SELECT count(*)::int as c FROM customers WHERE visit_count > 0 AND last_contact_at >= ${range.from.toISOString()}`;
    const convVolume = await sqlc<{ day: string; c: number }[]>`
      SELECT to_char(created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') as day, count(*)::int as c
      FROM conversations WHERE created_at >= ${range.from.toISOString()} AND created_at <= ${range.to.toISOString()}
      GROUP BY 1 ORDER BY 1
    `;
    const busyHours = await sqlc<{ hour: string; c: number }[]>`
      SELECT to_char(provider_timestamp AT TIME ZONE ${tz}, 'HH24') as hour, count(*)::int as c
      FROM messages WHERE direction = 'INBOUND' AND created_at >= ${range.from.toISOString()} AND created_at <= ${range.to.toISOString()}
      GROUP BY 1 ORDER BY 1
    `;
    const langSplit = await sqlc<{ language: string | null; c: number }[]>`
      SELECT language, count(*)::int as c FROM conversations
      WHERE created_at >= ${range.from.toISOString()} AND created_at <= ${range.to.toISOString()}
      GROUP BY 1
    `;
    const aiHandled = await sqlc<{ c: number }[]>`
      SELECT count(distinct conversation_id)::int as c FROM messages
      WHERE ai_generated AND created_at >= ${range.from.toISOString()} AND created_at <= ${range.to.toISOString()}
    `;
    const handoffs = await sqlc<{ c: number }[]>`
      SELECT count(*)::int as c FROM conversations
      WHERE state <> 'AI_ACTIVE' AND updated_at >= ${range.from.toISOString()} AND updated_at <= ${range.to.toISOString()}
    `;
    const latency = await sqlc<{ avg: number | null }[]>`
      SELECT avg(latency_ms)::float as avg FROM messages
      WHERE ai_generated AND latency_ms IS NOT NULL AND created_at >= ${range.from.toISOString()} AND created_at <= ${range.to.toISOString()}
    `;
    const funnelRows = await sqlc<{ type: string; c: number }[]>`
      SELECT type, count(*)::int as c FROM ai_events
      WHERE created_at >= ${range.from.toISOString()} AND created_at <= ${range.to.toISOString()}
      GROUP BY 1
    `;
    const funnelMap = Object.fromEntries(funnelRows.map((r) => [r.type, r.c]));
    const funnel = [
      { id: "conversation", label: "WhatsApp conversations", value: Number(convos[0]?.c ?? 0) },
      { id: "intent", label: "Booking intent", value: Number(funnelMap.booking_intent_detected ?? 0) },
      { id: "availability", label: "Availability checked", value: Number(funnelMap.availability_checked ?? 0) },
      { id: "offered", label: "Time offered", value: Number(funnelMap.slot_offered ?? 0) },
      { id: "booked", label: "Appointment booked", value: Number(funnelMap.appointment_created ?? 0) },
    ];

    return {
      range,
      appointments: {
        total: appts.length,
        completed: byStatus.COMPLETED ?? 0,
        cancelled: byStatus.CANCELLED ?? 0,
        noShow: byStatus.NO_SHOW ?? 0,
        upcoming: (byStatus.PENDING ?? 0) + (byStatus.CONFIRMED ?? 0),
        overTime,
        byService: Object.entries(byService).map(([name, value]) => ({ name, value })),
        byBarber: Object.entries(byBarber).map(([name, value]) => ({ name, value })),
        byWeekday: Object.entries(byWeekday).map(([name, value]) => ({ name, value })),
        byHour: Object.entries(byHour).map(([name, value]) => ({ name, value })),
      },
      whatsapp: {
        conversations: Number(convos[0]?.c ?? 0),
        messagesReceived: Number(inbound[0]?.c ?? 0),
        messagesSent: Number(outbound[0]?.c ?? 0),
        newContacts: Number(newContacts[0]?.c ?? 0),
        returningCustomers: Number(returning[0]?.c ?? 0),
        volume: convVolume,
        busyHours,
        languages: langSplit.map((l) => ({ name: l.language === "pt" ? "Portuguese" : "English", value: l.c })),
      },
      ai: {
        handledConversations: Number(aiHandled[0]?.c ?? 0),
        humanHandoffs: Number(handoffs[0]?.c ?? 0),
        conversions: Number(funnelMap.appointment_created ?? 0),
        avgResponseMs: latency[0]?.avg ? Math.round(latency[0].avg) : null,
        coverage: Number(convos[0]?.c ?? 0) ? Math.round((Number(aiHandled[0]?.c ?? 0) / Number(convos[0]?.c ?? 1)) * 100) : 0,
        knowledgeMisses: Number(funnelMap.knowledge_miss ?? 0),
        errors: Number(funnelMap.ai_error ?? 0),
      },
      funnel,
    };
  });

  app.get("/api/conversations/:id/activity", async (req) => {
    const id = (req.params as { id: string }).id;
    const db = getDb();
    const tools = await db.select().from(toolInvocations).where(eq(toolInvocations.conversationId, id)).orderBy(toolInvocations.createdAt);
    const events = await db.select().from(aiEvents).where(eq(aiEvents.conversationId, id)).orderBy(aiEvents.createdAt);
    const items: Array<{ at: Date; kind: string; title: string; detail?: string }> = [];
    for (const t of tools) {
      const result = t.result as Record<string, unknown> | null;
      let detail: string | undefined;
      if (t.toolName === "get_available_slots" && result && Array.isArray(result.slots)) {
        detail = (result.slots as Array<{ display?: string }>).map((s) => s.display).filter(Boolean).join(" · ");
      }
      if (t.toolName === "create_appointment" && result && result.when) detail = String(result.when);
      items.push({ at: t.createdAt, kind: "tool", title: TOOL_LABELS[t.toolName] ?? t.toolName, detail });
    }
    for (const e of events) {
      const payload = e.payload as Record<string, unknown>;
      if (e.type === "language_detected") {
        items.push({ at: e.createdAt, kind: "event", title: `Language: ${payload.language === "pt" ? "Portuguese" : "English"}` });
      }
    }
    items.sort((a, b) => a.at.getTime() - b.at.getTime());
    return { items };
  });

  app.get("/api/appointments/:id", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!z.string().uuid().safeParse(id).success) return reply.callNotFound();
    const db = getDb();
    const [row] = await db
      .select({ appointment: appointments, customer: customers, service: services, barber: barbers })
      .from(appointments)
      .innerJoin(customers, eq(customers.id, appointments.customerId))
      .innerJoin(services, eq(services.id, appointments.serviceId))
      .innerJoin(barbers, eq(barbers.id, appointments.barberId))
      .where(eq(appointments.id, id))
      .limit(1);
    if (!row) return reply.code(404).send({ error: "Not found" });
    const history = await db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityType, "appointment"), eq(auditLogs.entityId, id)))
      .orderBy(desc(auditLogs.createdAt))
      .limit(20);
    return { appointment: { ...row.appointment, customer: row.customer, service: row.service, barber: row.barber }, activity: history };
  });

  app.post("/api/customers", async (req) => {
    const body = z
      .object({
        phone: z.string().min(7).max(32),
        displayName: z.string().min(1).max(80),
        preferredLanguage: z.enum(["en", "pt"]).optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const digits = body.phone.replace(/\D/g, "");
    const waJid = `${digits}@s.whatsapp.net`;
    const [row] = await getDb()
      .insert(customers)
      .values({
        waJid,
        phone: body.phone,
        displayName: body.displayName,
        preferredLanguage: body.preferredLanguage ?? "en",
        notes: body.notes,
      })
      .onConflictDoNothing()
      .returning();
    if (row) return { customer: row };
    const [existing] = await getDb().select().from(customers).where(eq(customers.waJid, waJid)).limit(1);
    return { customer: existing };
  });

  app.post("/api/services/:id/duplicate", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const db = getDb();
    const [src] = await db.select().from(services).where(eq(services.id, id)).limit(1);
    if (!src) return reply.code(404).send({ error: "Not found" });
    const [row] = await db
      .insert(services)
      .values({
        slug: `${src.slug}-copy-${Date.now().toString(36)}`,
        nameEn: `${src.nameEn} copy`,
        namePt: `${src.namePt} (cópia)`,
        descriptionEn: src.descriptionEn,
        descriptionPt: src.descriptionPt,
        durationMinutes: src.durationMinutes,
        bufferMinutes: src.bufferMinutes,
        bufferBeforeMinutes: src.bufferBeforeMinutes,
        priceCents: src.priceCents,
        enabled: false,
        bookable: false,
        durationStatus: src.durationStatus,
        priceStatus: src.priceStatus,
      })
      .returning();
    return { service: row };
  });

  app.post("/api/services/:id/archive", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const [row] = await getDb()
      .update(services)
      .set({ enabled: false, bookable: false, archivedAt: new Date(), updatedAt: new Date() })
      .where(eq(services.id, id))
      .returning();
    if (!row) return reply.code(404).send({ error: "Not found" });
    await audit({ actorUserId: req.user!.id, action: "service.archive", entityType: "service", entityId: id, ip: req.ip });
    return { service: row };
  });

  app.delete("/api/services/:id", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const db = getDb();
    const used = await db.select({ id: appointments.id }).from(appointments).where(eq(appointments.serviceId, id)).limit(1);
    if (used[0]) {
      const [row] = await db
        .update(services)
        .set({ enabled: false, bookable: false, archivedAt: new Date(), updatedAt: new Date() })
        .where(eq(services.id, id))
        .returning();
      return { service: row, archived: true };
    }
    await db.delete(services).where(eq(services.id, id));
    return { ok: true, deleted: true };
  });

  app.put("/api/barbers/:id/breaks", async (req) => {
    const id = (req.params as { id: string }).id;
    const body = z
      .object({
        breaks: z.array(
          z.object({
            weekday: z.number().min(1).max(7).nullable(),
            startsAt: z.string(),
            endsAt: z.string(),
            label: z.string().optional(),
          }),
        ),
      })
      .parse(req.body);
    const db = getDb();
    await db.delete(barberBreaks).where(eq(barberBreaks.barberId, id));
    if (body.breaks.length) {
      await db.insert(barberBreaks).values(body.breaks.map((b) => ({ ...b, barberId: id })));
    }
    return { ok: true };
  });

  app.post("/api/business/special-hours", async (req) => {
    const body = z
      .object({
        date: z.string(),
        closed: z.boolean(),
        opensAt: z.string().nullable().optional(),
        closesAt: z.string().nullable().optional(),
        note: z.string().optional(),
      })
      .parse(req.body);
    const db = getDb();
    const [row] = await db
      .insert(specialHours)
      .values(body)
      .onConflictDoUpdate({
        target: specialHours.date,
        set: { closed: body.closed, opensAt: body.opensAt ?? null, closesAt: body.closesAt ?? null, note: body.note ?? null },
      })
      .returning();
    await audit({ actorUserId: req.user!.id, action: "business.special_hours", entityType: "special_hours", entityId: row?.id, after: row, ip: req.ip });
    return { special: row };
  });
  app.delete("/api/business/special-hours/:id", async (req) => {
    await getDb().delete(specialHours).where(eq(specialHours.id, (req.params as { id: string }).id));
    return { ok: true };
  });
  app.delete("/api/business/blocked-times/:id", async (req) => {
    const { blockedTimes } = await import("../db/schema.js");
    await getDb().delete(blockedTimes).where(eq(blockedTimes.id, (req.params as { id: string }).id));
    return { ok: true };
  });

  app.get("/api/settings/automation", async () => {
    const [ai] = await getDb().select().from(aiSettings).limit(1);
    const [biz] = await getDb().select().from(businessSettings).limit(1);
    return {
      settings: {
        enabled: ai?.enabled ?? true,
        repliesEnabled: ai?.repliesEnabled ?? true,
        autoBookingEnabled: biz?.autoBookingEnabled ?? false,
        autoRescheduleEnabled: biz?.autoRescheduleEnabled ?? false,
        autoCancelEnabled: biz?.autoCancelEnabled ?? false,
        escalateComplaints: biz?.escalateComplaints ?? true,
        escalateUnknown: biz?.escalateUnknown ?? true,
        englishEnabled: ai?.englishEnabled ?? true,
        portugueseEnabled: ai?.portugueseEnabled ?? true,
        tonePreset: ai?.tonePreset ?? "friendly",
        customInstructions: ai?.customInstructions ?? "",
      },
    };
  });

  app.patch("/api/settings/automation", async (req) => {
    const body = z
      .object({
        enabled: z.boolean().optional(),
        repliesEnabled: z.boolean().optional(),
        autoBookingEnabled: z.boolean().optional(),
        autoRescheduleEnabled: z.boolean().optional(),
        autoCancelEnabled: z.boolean().optional(),
        escalateComplaints: z.boolean().optional(),
        escalateUnknown: z.boolean().optional(),
        englishEnabled: z.boolean().optional(),
        portugueseEnabled: z.boolean().optional(),
        tonePreset: z.enum(["professional", "friendly", "casual"]).optional(),
        customInstructions: z.string().max(800).nullable().optional(),
      })
      .parse(req.body);
    const db = getDb();
    const aiPatch: Record<string, unknown> = { updatedAt: new Date() };
    const bizPatch: Record<string, unknown> = { updatedAt: new Date() };
    if (body.enabled !== undefined) aiPatch.enabled = body.enabled;
    if (body.repliesEnabled !== undefined) aiPatch.repliesEnabled = body.repliesEnabled;
    if (body.englishEnabled !== undefined) aiPatch.englishEnabled = body.englishEnabled;
    if (body.portugueseEnabled !== undefined) aiPatch.portugueseEnabled = body.portugueseEnabled;
    if (body.tonePreset !== undefined) aiPatch.tonePreset = body.tonePreset;
    if (body.customInstructions !== undefined) aiPatch.customInstructions = body.customInstructions;
    if (body.autoBookingEnabled !== undefined) bizPatch.autoBookingEnabled = body.autoBookingEnabled;
    if (body.autoRescheduleEnabled !== undefined) bizPatch.autoRescheduleEnabled = body.autoRescheduleEnabled;
    if (body.autoCancelEnabled !== undefined) bizPatch.autoCancelEnabled = body.autoCancelEnabled;
    if (body.escalateComplaints !== undefined) bizPatch.escalateComplaints = body.escalateComplaints;
    if (body.escalateUnknown !== undefined) bizPatch.escalateUnknown = body.escalateUnknown;
    if (Object.keys(aiPatch).length > 1) await db.update(aiSettings).set(aiPatch).where(eq(aiSettings.id, "default"));
    if (Object.keys(bizPatch).length > 1) await db.update(businessSettings).set(bizPatch).where(eq(businessSettings.id, "default"));
    await audit({ actorUserId: req.user!.id, action: "automation.update", entityType: "settings", after: body, ip: req.ip });
    return { ok: true };
  });

  app.patch("/api/account/password", async (req, reply) => {
    const body = z.object({ current: z.string().min(1), next: z.string().min(10) }).parse(req.body);
    const db = getDb();
    const [user] = await db.select().from(users).where(eq(users.id, req.user!.id)).limit(1);
    if (!user || !(await verifyPassword(body.current, user.passwordHash))) {
      return reply.code(400).send({ error: "Current password is incorrect" });
    }
    await db.update(users).set({ passwordHash: await hashPassword(body.next), updatedAt: new Date() }).where(eq(users.id, user.id));
    return { ok: true };
  });
}

void knowledgeEntries;
void businessHours;
void recordAiEvent;
void notifyOwner;
void isNull;
void gte;
void lte;
void and;
void whatsappInstances;
