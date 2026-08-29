import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, gte, lte, sql } from "drizzle-orm";
import { loadConfig } from "../config.js";
import { getDb } from "../db/client.js";
import {
  aiSettings,
  appointments,
  auditLogs,
  barberBreaks,
  barberHours,
  barberServices,
  barbers,
  blockedTimes,
  businessHours,
  businessSettings,
  conversations,
  customers,
  knowledgeEntries,
  messages,
  notificationTemplates,
  services,
  specialHours,
  users,
  whatsappInstances,
} from "../db/schema.js";
import { audit } from "../audit/log.js";
import { timingSafeStringEqual } from "../lib/crypto.js";
import { hashPassword } from "../lib/crypto.js";
import { computeReadiness } from "../readiness/index.js";
import {
  cancelAppointmentSafe,
  createAppointmentSafe,
  getAvailableSlots,
  rescheduleAppointmentSafe,
  updateAppointmentStatus,
} from "../scheduling/booking.js";
import { enqueueRemindersForAppointment } from "../jobs/reminders.js";
import { normalizeWebhook } from "../whatsapp/normalize.js";
import { getWhatsAppProvider } from "../whatsapp/provider.js";
import { applyConnection, applyStatus, claimEvent, ingestInbound, sendOutbound } from "../conversation/pipeline.js";
import { clearSessionCookie, login, requireAdmin, requireUser, setSessionCookie, destroySession, COOKIE } from "./auth.js";
import { emitRealtime } from "./realtime.js";
import { registerDeskRoutes } from "./desk.js";
import { friendlyWhatsAppError, publicWhatsAppState } from "../ops/whatsapp-errors.js";
import { notifyOwner } from "../ops/notifications.js";
import { recordAiEvent } from "../ops/ai-events.js";

function userGuard(app: FastifyInstance) {
  app.addHook("preHandler", requireUser);
}

export async function registerRoutes(app: FastifyInstance) {
  const cfg = loadConfig();

  app.post(
    "/api/auth/login",
    {
      config: {
        rateLimit: { max: cfg.AUTH_RATE_LIMIT_MAX, timeWindow: cfg.AUTH_RATE_LIMIT_WINDOW_MS },
      },
    },
    async (req, reply) => {
      const body = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
      const result = await login(body.email, body.password, req.ip, req.headers["user-agent"]);
      if (!result) return reply.code(401).send({ error: "Invalid credentials", code: "INVALID_LOGIN" });
      setSessionCookie(reply, result.session.token, result.session.expires);
      return {
        user: { id: result.user.id, email: result.user.email, name: result.user.name, role: result.user.role },
      };
    },
  );

  app.post("/api/auth/logout", async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await destroySession(token);
    clearSessionCookie(reply);
    return { ok: true };
  });

  app.get("/api/auth/me", { preHandler: requireUser }, async (req) => ({ user: req.user }));

  app.post("/webhooks/whatsapp", async (req, reply) => {
    const secret = cfg.WEBHOOK_SECRET || cfg.EVOLUTION_API_KEY;
    if (secret) {
      const header =
        headerStr(req.headers["x-webhook-secret"]) ||
        headerStr(req.headers["apikey"]) ||
        headerStr(req.headers["x-api-key"]) ||
        headerStr((req.query as { apikey?: string }).apikey);
      if (!header || !timingSafeStringEqual(header, secret)) {
        return reply.code(401).send({ error: "Unauthorized webhook" });
      }
    }
    const event = normalizeWebhook(req.body, req.headers as Record<string, string | string[] | undefined>);
    const eventId =
      event.kind === "message"
        ? event.message.eventId
        : event.kind === "status"
          ? event.status.eventId
          : event.kind === "connection"
            ? event.connection.eventId
            : event.eventId;
    const eventType =
      event.kind === "ignored"
        ? event.eventType
        : event.kind === "message"
          ? event.message.eventType
          : event.kind;
    const claimed = await claimEvent(cfg.WHATSAPP_PROVIDER, eventId, eventType);
    if (!claimed) return { ok: true, duplicate: true };
    if (event.kind === "message") await ingestInbound(event.message);
    if (event.kind === "status") await applyStatus(event.status);
    if (event.kind === "connection") await applyConnection(event.connection);
    return { ok: true };
  });

  if (cfg.NODE_ENV !== "production") {
    app.post("/api/dev/inbound", { preHandler: requireUser }, async (req) => {
      const body = z
        .object({
          jid: z.string(),
          text: z.string(),
          name: z.string().optional(),
        })
        .parse(req.body);
      await ingestInbound({
        eventId: `dev-${Date.now()}`,
        eventType: "DEV",
        instanceName: cfg.EVOLUTION_INSTANCE,
        providerMessageId: `dev-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        fromMe: false,
        chatJid: body.jid.includes("@") ? body.jid : `${body.jid}@s.whatsapp.net`,
        senderJid: body.jid,
        senderName: body.name,
        timestamp: new Date(),
        type: "TEXT",
        text: body.text,
        raw: { dev: true },
      });
      return { ok: true };
    });
  }

  await app.register(async (r) => {
    userGuard(r);
    await registerDeskRoutes(r);

    r.get("/api/readiness", async () => computeReadiness());

    r.get("/api/analytics/overview", async () => {
      const db = getDb();
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      const [biz] = await db.select().from(businessSettings).limit(1);
      const tzOffsetNote = biz?.timezone;
      const todayAppts = await db
        .select()
        .from(appointments)
        .where(and(gte(appointments.startsAt, start), lte(appointments.startsAt, new Date(start.getTime() + 86400000))));
      const upcoming = await db
        .select()
        .from(appointments)
        .where(and(gte(appointments.startsAt, new Date()), eq(appointments.status, "CONFIRMED")))
        .limit(8);
      const convosToday = await db
        .select()
        .from(conversations)
        .where(gte(conversations.lastMessageAt, start));
      const newCustomers = await db.select().from(customers).where(gte(customers.firstContactAt, start));
      const cancelled = todayAppts.filter((a) => a.status === "CANCELLED").length;
      const noShow = todayAppts.filter((a) => a.status === "NO_SHOW").length;
      const [wa] = await db.select().from(whatsappInstances).limit(1);
      const inboundToday = await db
        .select({ c: sql<number>`count(*)` })
        .from(messages)
        .where(and(eq(messages.direction, "INBOUND"), gte(messages.createdAt, start)));
      const aiToday = await db
        .select({ c: sql<number>`count(*)` })
        .from(messages)
        .where(and(eq(messages.aiGenerated, true), gte(messages.createdAt, start)));
      const handoffs = convosToday.filter((c) => c.state !== "AI_ACTIVE").length;
      const bookings = await db.select().from(appointments).where(gte(appointments.createdAt, start));
      return {
        timezone: tzOffsetNote,
        appointmentsToday: todayAppts.filter((a) => ["PENDING", "CONFIRMED", "COMPLETED"].includes(a.status)).length,
        upcoming: upcoming.length,
        newCustomers: newCustomers.length,
        conversationsToday: convosToday.length,
        aiHandled: Number(aiToday[0]?.c ?? 0),
        humanHandoffs: handoffs,
        cancelled,
        noShows: noShow,
        whatsapp: wa?.status ?? "DISCONNECTED",
        messagesReceived: Number(inboundToday[0]?.c ?? 0),
        bookingsToday: bookings.filter((b) => b.source === "WHATSAPP").length,
      };
    });

    r.get("/api/conversations", async (req) => {
      const q = req.query as { filter?: string; q?: string; limit?: string };
      const db = getDb();
      const filter = q.filter ?? "all";
      const search = (q.q ?? "").trim();
      const limit = Math.min(80, Math.max(10, Number(q.limit ?? 50) || 50));
      const rows = await db
        .select({
          conversation: conversations,
          customer: customers,
        })
        .from(conversations)
        .innerJoin(customers, eq(customers.id, conversations.customerId))
        .orderBy(desc(conversations.lastMessageAt))
        .limit(200);
      const upcoming = await db
        .select()
        .from(appointments)
        .where(and(gte(appointments.startsAt, new Date()), sql`status IN ('PENDING','CONFIRMED')`));
      const byCustomer = new Map(upcoming.map((a) => [a.customerId, a]));
      let items = rows.map((row) => ({
        ...row.conversation,
        customer: row.customer,
        upcomingAppointment: byCustomer.get(row.customer.id) ?? null,
      }));
      if (search) {
        const s = search.toLowerCase();
        items = items.filter(
          (i) =>
            (i.customer.displayName ?? "").toLowerCase().includes(s) ||
            (i.customer.preferredName ?? "").toLowerCase().includes(s) ||
            i.customer.phone.includes(search) ||
            (i.lastMessagePreview ?? "").toLowerCase().includes(s),
        );
      }
      if (filter === "unread") items = items.filter((i) => i.unreadCount > 0);
      if (filter === "ai") items = items.filter((i) => i.state === "AI_ACTIVE");
      if (filter === "human") items = items.filter((i) => i.state !== "AI_ACTIVE");
      if (filter === "attention") items = items.filter((i) => i.state === "WAITING_FOR_HUMAN" || i.unreadCount > 0);
      if (filter === "booked") items = items.filter((i) => i.upcomingAppointment);
      return { items: items.slice(0, limit) };
    });

    r.get("/api/conversations/:id", async (req, reply) => {
      const id = (req.params as { id: string }).id;
      const db = getDb();
      const [conv] = await db.select().from(conversations).where(eq(conversations.id, id)).limit(1);
      if (!conv) return reply.code(404).send({ error: "Not found" });
      const [customer] = await db.select().from(customers).where(eq(customers.id, conv.customerId)).limit(1);
      const msgs = await db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(messages.providerTimestamp);
      const appts = await db.select().from(appointments).where(eq(appointments.customerId, conv.customerId)).orderBy(desc(appointments.startsAt));
      return { conversation: conv, customer, messages: msgs, appointments: appts };
    });

    r.post("/api/conversations/:id/read", async (req) => {
      const id = (req.params as { id: string }).id;
      await getDb().update(conversations).set({ unreadCount: 0, updatedAt: new Date() }).where(eq(conversations.id, id));
      return { ok: true };
    });

    r.post("/api/conversations/:id/takeover", async (req) => {
      const id = (req.params as { id: string }).id;
      const db = getDb();
      const [before] = await db.select().from(conversations).where(eq(conversations.id, id)).limit(1);
      await db
        .update(conversations)
        .set({ state: "HUMAN_ACTIVE", assignedUserId: req.user!.id, updatedAt: new Date() })
        .where(eq(conversations.id, id));
      await audit({
        actorUserId: req.user!.id,
        actorLabel: req.user!.email,
        action: "conversation.takeover",
        entityType: "conversation",
        entityId: id,
        before,
        after: { state: "HUMAN_ACTIVE" },
        ip: req.ip,
      });
      emitRealtime("conversation.state", { conversationId: id, state: "HUMAN_ACTIVE" });
      await recordAiEvent({ type: "human_takeover", conversationId: id, payload: { via: "button" } });
      await notifyOwner({
        type: "human_takeover",
        title: "Conversation taken over",
        body: "You are now handling a customer conversation.",
        entityType: "conversation",
        entityId: id,
      });
      return { ok: true };
    });

    r.post("/api/conversations/:id/release", async (req) => {
      const id = (req.params as { id: string }).id;
      await getDb()
        .update(conversations)
        .set({ state: "AI_ACTIVE", assignedUserId: null, handoffReason: null, updatedAt: new Date() })
        .where(eq(conversations.id, id));
      await audit({
        actorUserId: req.user!.id,
        actorLabel: req.user!.email,
        action: "conversation.release",
        entityType: "conversation",
        entityId: id,
        ip: req.ip,
      });
      emitRealtime("conversation.state", { conversationId: id, state: "AI_ACTIVE" });
      await recordAiEvent({ type: "returned_to_ai", conversationId: id });
      return { ok: true };
    });

    r.post("/api/conversations/:id/messages", async (req, reply) => {
      const id = (req.params as { id: string }).id;
      const body = z.object({ text: z.string().min(1).max(4000) }).parse(req.body);
      const db = getDb();
      const [conv] = await db.select().from(conversations).where(eq(conversations.id, id)).limit(1);
      if (!conv) return reply.code(404).send({ error: "Not found" });
      const msg = await sendOutbound({
        conversationId: id,
        customerId: conv.customerId,
        text: body.text,
        humanGenerated: true,
      });
      if (conv.state !== "HUMAN_ACTIVE") {
        await db
          .update(conversations)
          .set({ state: "HUMAN_ACTIVE", assignedUserId: req.user!.id, updatedAt: new Date() })
          .where(eq(conversations.id, id));
        await recordAiEvent({ type: "human_takeover", conversationId: id, customerId: conv.customerId, payload: { via: "composer" } });
        emitRealtime("conversation.state", { conversationId: id, state: "HUMAN_ACTIVE" });
      }
      return { message: msg };
    });

    r.get("/api/customers", async (req) => {
      const q = String((req.query as { q?: string }).q ?? "").trim();
      const db = getDb();
      const rows = q
        ? await db
            .select()
            .from(customers)
            .where(sql`phone ILIKE ${"%" + q + "%"} OR coalesce(display_name,'') ILIKE ${"%" + q + "%"} OR coalesce(preferred_name,'') ILIKE ${"%" + q + "%"}`)
            .orderBy(desc(customers.lastContactAt))
            .limit(100)
        : await db.select().from(customers).orderBy(desc(customers.lastContactAt)).limit(100);
      return { items: rows };
    });

    r.get("/api/customers/:id", async (req, reply) => {
      const id = (req.params as { id: string }).id;
      const db = getDb();
      const [c] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
      if (!c) return reply.code(404).send({ error: "Not found" });
      const appts = await db.select().from(appointments).where(eq(appointments.customerId, id)).orderBy(desc(appointments.startsAt));
      const [conv] = await db.select().from(conversations).where(eq(conversations.customerId, id)).limit(1);
      const msgs = conv
        ? await db.select().from(messages).where(eq(messages.conversationId, conv.id)).orderBy(desc(messages.providerTimestamp)).limit(40)
        : [];
      const visits = appts.filter((a) => a.status === "COMPLETED").length;
      const cancellations = appts.filter((a) => a.status === "CANCELLED").length;
      const noShows = appts.filter((a) => a.status === "NO_SHOW").length;
      return {
        customer: c,
        appointments: appts,
        conversation: conv ?? null,
        recentMessages: msgs,
        metrics: { visits, appointments: appts.length, cancellations, noShows },
      };
    });

    r.patch("/api/customers/:id", async (req) => {
      const id = (req.params as { id: string }).id;
      const body = z
        .object({
          preferredName: z.string().optional(),
          notes: z.string().optional(),
          preferredLanguage: z.enum(["en", "pt"]).optional(),
        })
        .parse(req.body);
      const [row] = await getDb().update(customers).set({ ...body, updatedAt: new Date() }).where(eq(customers.id, id)).returning();
      return { customer: row };
    });

    r.get("/api/customers/:id/export", async (req, reply) => {
      const id = (req.params as { id: string }).id;
      const db = getDb();
      const [c] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
      if (!c) return reply.code(404).send({ error: "Not found" });
      const [conv] = await db.select().from(conversations).where(eq(conversations.customerId, id)).limit(1);
      const msgs = conv
        ? await db.select().from(messages).where(eq(messages.conversationId, conv.id))
        : [];
      const appts = await db.select().from(appointments).where(eq(appointments.customerId, id));
      return { customer: c, messages: msgs, appointments: appts };
    });

    r.delete("/api/customers/:id", { preHandler: requireAdmin }, async (req) => {
      const id = (req.params as { id: string }).id;
      const db = getDb();
      await db.delete(appointments).where(eq(appointments.customerId, id));
      await db.delete(conversations).where(eq(conversations.customerId, id));
      await db.delete(customers).where(eq(customers.id, id));
      await audit({
        actorUserId: req.user!.id,
        action: "customer.delete",
        entityType: "customer",
        entityId: id,
        ip: req.ip,
      });
      return { ok: true };
    });

    r.get("/api/appointments", async (req) => {
      const q = req.query as { from?: string; to?: string };
      const db = getDb();
      const from = q.from ? new Date(q.from) : new Date(Date.now() - 86400000);
      const to = q.to ? new Date(q.to) : new Date(Date.now() + 14 * 86400000);
      const rows = await db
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
        .where(and(gte(appointments.startsAt, from), lte(appointments.startsAt, to)))
        .orderBy(appointments.startsAt);
      return {
        items: rows.map((r) => ({ ...r.appointment, customer: r.customer, service: r.service, barber: r.barber })),
      };
    });

    r.post("/api/appointments", async (req, reply) => {
      const body = z
        .object({
          customerId: z.string().uuid(),
          serviceId: z.string().uuid(),
          barberId: z.string().uuid(),
          startsAt: z.string(),
          notes: z.string().optional(),
        })
        .parse(req.body);
      const result = await createAppointmentSafe({
        customerId: body.customerId,
        serviceId: body.serviceId,
        barberId: body.barberId,
        startsAt: new Date(body.startsAt),
        source: "DASHBOARD",
        notes: body.notes,
        createdBy: req.user!.id,
      });
      if (!result.ok) return reply.code(409).send({ error: result.reason, code: result.reason });
      if (result.created) await enqueueRemindersForAppointment(result.appointment.id);
      await audit({
        actorUserId: req.user!.id,
        action: "appointment.create",
        entityType: "appointment",
        entityId: result.appointment.id,
        after: result.appointment,
        ip: req.ip,
      });
      emitRealtime("appointment.changed", { appointmentId: result.appointment.id });
      return { appointment: result.appointment };
    });

    r.post("/api/appointments/:id/reschedule", async (req, reply) => {
      const id = (req.params as { id: string }).id;
      const body = z.object({ startsAt: z.string(), barberId: z.string().uuid().optional() }).parse(req.body);
      const result = await rescheduleAppointmentSafe({
        appointmentId: id,
        startsAt: new Date(body.startsAt),
        barberId: body.barberId,
        actorUserId: req.user!.id,
      });
      if (!result.ok) return reply.code(409).send({ error: result.reason, code: result.reason });
      await audit({
        actorUserId: req.user!.id,
        action: "appointment.reschedule",
        entityType: "appointment",
        entityId: id,
        after: result.appointment,
        ip: req.ip,
      });
      emitRealtime("appointment.changed", { appointmentId: id });
      return { appointment: result.appointment };
    });

    r.post("/api/appointments/:id/cancel", async (req, reply) => {
      const id = (req.params as { id: string }).id;
      const body = z.object({ note: z.string().optional() }).parse(req.body ?? {});
      const result = await cancelAppointmentSafe({ appointmentId: id, note: body.note, actorUserId: req.user!.id });
      if (!result.ok) return reply.code(409).send({ error: result.reason });
      await audit({
        actorUserId: req.user!.id,
        action: "appointment.cancel",
        entityType: "appointment",
        entityId: id,
        ip: req.ip,
      });
      emitRealtime("appointment.changed", { appointmentId: id });
      return { appointment: result.appointment };
    });

    r.post("/api/appointments/:id/status", async (req, reply) => {
      const id = (req.params as { id: string }).id;
      const body = z.object({ status: z.enum(["COMPLETED", "NO_SHOW", "CONFIRMED", "PENDING"]) }).parse(req.body);
      const row = await updateAppointmentStatus(id, body.status);
      if (!row) return reply.code(404).send({ error: "Not found" });
      if (body.status === "COMPLETED") {
        const { enqueueFollowupForAppointment } = await import("../jobs/reminders.js");
        await enqueueFollowupForAppointment(id);
      }
      await audit({
        actorUserId: req.user!.id,
        action: "appointment.status",
        entityType: "appointment",
        entityId: id,
        after: { status: body.status },
        ip: req.ip,
      });
      return { appointment: row };
    });

    r.get("/api/appointments/slots", async (req, reply) => {
      const q = z
        .object({ barberId: z.string().uuid(), serviceId: z.string().uuid(), from: z.string(), to: z.string() })
        .parse(req.query);
      const result = await getAvailableSlots({
        barberId: q.barberId,
        serviceId: q.serviceId,
        from: new Date(q.from),
        to: new Date(q.to),
      });
      if (!result.ok) return reply.code(400).send({ error: result.reason, slots: [] });
      return { slots: result.slots };
    });

    r.get("/api/services", async () => ({ items: await getDb().select().from(services).orderBy(services.sortOrder) }));
    r.post("/api/services", async (req) => {
      const body = z
        .object({
          slug: z.string(),
          nameEn: z.string(),
          namePt: z.string(),
          descriptionEn: z.string().optional(),
          descriptionPt: z.string().optional(),
          durationMinutes: z.number().int().positive().nullable().optional(),
          bufferMinutes: z.number().int().min(0).optional(),
          bufferBeforeMinutes: z.number().int().min(0).optional(),
          priceCents: z.number().int().min(0).nullable().optional(),
          enabled: z.boolean().optional(),
          bookable: z.boolean().optional(),
          durationStatus: z.enum(["VERIFIED", "NEEDS_CONFIRMATION", "UNCONFIRMED"]).optional(),
          priceStatus: z.enum(["VERIFIED", "NEEDS_CONFIRMATION", "UNCONFIRMED"]).optional(),
          barberIds: z.array(z.string().uuid()).optional(),
        })
        .parse(req.body);
      const { barberIds, ...rest } = body;
      const [row] = await getDb().insert(services).values(rest).returning();
      if (barberIds?.length) {
        await getDb().insert(barberServices).values(barberIds.map((barberId) => ({ barberId, serviceId: row.id })));
      }
      await audit({ actorUserId: req.user!.id, action: "service.create", entityType: "service", entityId: row.id, after: row, ip: req.ip });
      return { service: row };
    });
    r.patch("/api/services/:id", async (req) => {
      const id = (req.params as { id: string }).id;
      const body = z
        .object({
          nameEn: z.string().optional(),
          namePt: z.string().optional(),
          descriptionEn: z.string().nullable().optional(),
          descriptionPt: z.string().nullable().optional(),
          durationMinutes: z.number().int().positive().nullable().optional(),
          bufferMinutes: z.number().int().min(0).optional(),
          bufferBeforeMinutes: z.number().int().min(0).optional(),
          priceCents: z.number().int().min(0).nullable().optional(),
          enabled: z.boolean().optional(),
          bookable: z.boolean().optional(),
          durationStatus: z.enum(["VERIFIED", "NEEDS_CONFIRMATION", "UNCONFIRMED"]).optional(),
          priceStatus: z.enum(["VERIFIED", "NEEDS_CONFIRMATION", "UNCONFIRMED"]).optional(),
          barberIds: z.array(z.string().uuid()).optional(),
        })
        .parse(req.body);
      const db = getDb();
      const { barberIds, ...rest } = body;
      const [before] = await db.select().from(services).where(eq(services.id, id)).limit(1);
      const [row] = await db.update(services).set({ ...rest, updatedAt: new Date() }).where(eq(services.id, id)).returning();
      if (barberIds) {
        await db.delete(barberServices).where(eq(barberServices.serviceId, id));
        if (barberIds.length) {
          await db.insert(barberServices).values(barberIds.map((barberId) => ({ barberId, serviceId: id })));
        }
      }
      await audit({
        actorUserId: req.user!.id,
        action: "service.update",
        entityType: "service",
        entityId: id,
        before,
        after: row,
        ip: req.ip,
      });
      return { service: row };
    });

    r.get("/api/barbers", async () => {
      const db = getDb();
      const team = await db.select().from(barbers);
      const hours = await db.select().from(barberHours);
      const links = await db.select().from(barberServices);
      const breaks = await db.select().from(barberBreaks);
      return {
        items: team.map((b) => ({
          ...b,
          hours: hours.filter((h) => h.barberId === b.id),
          breaks: breaks.filter((h) => h.barberId === b.id),
          serviceIds: links.filter((l) => l.barberId === b.id).map((l) => l.serviceId),
        })),
      };
    });
    r.post("/api/barbers", async (req) => {
      const body = z.object({ name: z.string(), displayName: z.string(), active: z.boolean().optional(), bookable: z.boolean().optional(), photoUrl: z.string().nullable().optional() }).parse(req.body);
      const [row] = await getDb().insert(barbers).values(body).returning();
      return { barber: row };
    });
    r.patch("/api/barbers/:id", async (req) => {
      const id = (req.params as { id: string }).id;
      const body = z
        .object({
          name: z.string().optional(),
          displayName: z.string().optional(),
          active: z.boolean().optional(),
          bookable: z.boolean().optional(),
          notes: z.string().nullable().optional(),
          photoUrl: z.string().nullable().optional(),
          serviceIds: z.array(z.string().uuid()).optional(),
        })
        .parse(req.body);
      const db = getDb();
      const { serviceIds, ...rest } = body;
      const [row] = await db.update(barbers).set({ ...rest, updatedAt: new Date() }).where(eq(barbers.id, id)).returning();
      if (serviceIds) {
        await db.delete(barberServices).where(eq(barberServices.barberId, id));
        if (serviceIds.length) {
          await db.insert(barberServices).values(serviceIds.map((serviceId) => ({ barberId: id, serviceId })));
        }
      }
      return { barber: row };
    });

    r.put("/api/barbers/:id/hours", async (req) => {
      const id = (req.params as { id: string }).id;
      const body = z
        .object({
          hours: z.array(
            z.object({
              weekday: z.number().min(1).max(7),
              closed: z.boolean(),
              opensAt: z.string().nullable(),
              closesAt: z.string().nullable(),
            }),
          ),
        })
        .parse(req.body);
      const db = getDb();
      await db.delete(barberHours).where(eq(barberHours.barberId, id));
      await db.insert(barberHours).values(body.hours.map((h) => ({ ...h, barberId: id })));
      return { ok: true };
    });

    r.get("/api/knowledge", async () => ({ items: await getDb().select().from(knowledgeEntries).orderBy(knowledgeEntries.sortOrder) }));
    r.post("/api/knowledge", async (req) => {
      const body = z
        .object({
          category: z.string(),
          titleEn: z.string(),
          titlePt: z.string(),
          bodyEn: z.string(),
          bodyPt: z.string(),
          internal: z.boolean().optional(),
          enabled: z.boolean().optional(),
          confirmation: z.enum(["VERIFIED", "NEEDS_CONFIRMATION", "UNCONFIRMED"]).optional(),
        })
        .parse(req.body);
      const [row] = await getDb().insert(knowledgeEntries).values(body).returning();
      return { entry: row };
    });
    r.patch("/api/knowledge/:id", async (req) => {
      const id = (req.params as { id: string }).id;
      const body = z
        .object({
          category: z.string().optional(),
          titleEn: z.string().optional(),
          titlePt: z.string().optional(),
          bodyEn: z.string().optional(),
          bodyPt: z.string().optional(),
          internal: z.boolean().optional(),
          enabled: z.boolean().optional(),
          confirmation: z.enum(["VERIFIED", "NEEDS_CONFIRMATION", "UNCONFIRMED"]).optional(),
        })
        .parse(req.body);
      const [row] = await getDb().update(knowledgeEntries).set({ ...body, updatedAt: new Date() }).where(eq(knowledgeEntries.id, id)).returning();
      return { entry: row };
    });
    r.delete("/api/knowledge/:id", async (req) => {
      await getDb().delete(knowledgeEntries).where(eq(knowledgeEntries.id, (req.params as { id: string }).id));
      return { ok: true };
    });

    r.get("/api/business", async () => {
      const db = getDb();
      const [biz] = await db.select().from(businessSettings).limit(1);
      const hours = await db.select().from(businessHours);
      const special = await db.select().from(specialHours);
      const blocked = await db.select().from(blockedTimes);
      return { business: biz, hours, specialHours: special, blockedTimes: blocked };
    });
    r.patch("/api/business", async (req) => {
      const body = z
        .object({
          legalName: z.string().optional(),
          shortName: z.string().optional(),
          timezone: z.string().optional(),
          addressStreet: z.string().nullable().optional(),
          addressCity: z.string().nullable().optional(),
          phoneE164: z.string().nullable().optional(),
          phoneDisplay: z.string().nullable().optional(),
          whatsappE164: z.string().nullable().optional(),
          website: z.string().nullable().optional(),
          instagram: z.string().nullable().optional(),
          facebook: z.string().nullable().optional(),
          autoBookingEnabled: z.boolean().optional(),
          followupEnabled: z.boolean().optional(),
          reminder24hEnabled: z.boolean().optional(),
          reminder2hEnabled: z.boolean().optional(),
          slotIntervalMinutes: z.number().optional(),
          minNoticeMinutes: z.number().optional(),
          maxAdvanceDays: z.number().optional(),
          googleReviewUrl: z.string().nullable().optional(),
          bookingBufferMinutes: z.number().optional(),
          allowSameDayBooking: z.boolean().optional(),
          allowReschedule: z.boolean().optional(),
          allowCancel: z.boolean().optional(),
          allowRescheduleWhatsapp: z.boolean().optional(),
          allowCancelWhatsapp: z.boolean().optional(),
          cancellationCutoffMinutes: z.number().optional(),
          addressRegion: z.string().nullable().optional(),
          addressPostal: z.string().nullable().optional(),
          googleMapsUrl: z.string().nullable().optional(),
        })
        .parse(req.body);
      const db = getDb();
      const [before] = await db.select().from(businessSettings).limit(1);
      const [row] = await db.update(businessSettings).set({ ...body, updatedAt: new Date() }).where(eq(businessSettings.id, "default")).returning();
      await audit({
        actorUserId: req.user!.id,
        action: "business.update",
        entityType: "business",
        entityId: "default",
        before,
        after: row,
        ip: req.ip,
      });
      return { business: row };
    });
    r.put("/api/business/hours", async (req) => {
      const body = z
        .object({
          hours: z.array(
            z.object({
              weekday: z.number().min(1).max(7),
              closed: z.boolean(),
              opensAt: z.string().nullable(),
              closesAt: z.string().nullable(),
            }),
          ),
        })
        .parse(req.body);
      const db = getDb();
      await db.delete(businessHours);
      await db.insert(businessHours).values(body.hours);
      await audit({ actorUserId: req.user!.id, action: "business.hours", entityType: "business_hours", ip: req.ip });
      return { ok: true };
    });

    r.post("/api/business/blocked-times", async (req) => {
      const body = z
        .object({
          barberId: z.string().uuid().nullable().optional(),
          startsAt: z.string(),
          endsAt: z.string(),
          reason: z.string().optional(),
        })
        .parse(req.body);
      const [row] = await getDb()
        .insert(blockedTimes)
        .values({
          barberId: body.barberId ?? null,
          startsAt: new Date(body.startsAt),
          endsAt: new Date(body.endsAt),
          reason: body.reason,
          createdBy: req.user!.id,
        })
        .returning();
      return { blocked: row };
    });

    r.get("/api/ai", async () => {
      const [row] = await getDb().select().from(aiSettings).limit(1);
      return {
        settings: {
          enabled: row?.enabled,
          repliesEnabled: row?.repliesEnabled,
          englishEnabled: row?.englishEnabled,
          portugueseEnabled: row?.portugueseEnabled,
          tonePreset: row?.tonePreset,
          customInstructions: row?.customInstructions,
        },
      };
    });
    r.patch("/api/ai", async (req) => {
      const body = z
        .object({
          enabled: z.boolean().optional(),
          repliesEnabled: z.boolean().optional(),
          englishEnabled: z.boolean().optional(),
          portugueseEnabled: z.boolean().optional(),
          tonePreset: z.enum(["professional", "friendly", "casual"]).optional(),
          customInstructions: z.string().max(800).nullable().optional(),
        })
        .parse(req.body);
      const [row] = await getDb().update(aiSettings).set({ ...body, updatedAt: new Date() }).where(eq(aiSettings.id, "default")).returning();
      await audit({ actorUserId: req.user!.id, action: "ai.update", entityType: "ai_settings", after: body, ip: req.ip });
      return { settings: { enabled: row.enabled, repliesEnabled: row.repliesEnabled, tonePreset: row.tonePreset } };
    });

    r.get("/api/whatsapp", async () => {
      const [row] = await getDb().select().from(whatsappInstances).limit(1);
      const provider = getWhatsAppProvider();
      let live: Awaited<ReturnType<typeof provider.getStatus>> | null = null;
      try {
        live = await provider.getStatus();
      } catch (err) {
        live = { state: "ERROR", lastError: err instanceof Error ? err.message : String(err) };
      }
      const state = publicWhatsAppState(live?.state ?? row?.status);
      return {
        status: state,
        phone: live?.phone ?? row?.phone ?? null,
        lastConnectedAt: row?.lastConnectedAt ?? null,
        lastInboundAt: row?.lastInboundAt ?? null,
        lastOutboundAt: row?.lastOutboundAt ?? null,
        qr: live?.qrBase64 ?? row?.qrBase64 ?? null,
        error: friendlyWhatsAppError(live?.lastError ?? row?.lastError),
      };
    });
    r.post("/api/whatsapp/connect", async (req, reply) => {
      const provider = getWhatsAppProvider();
      try {
        await provider.ensureInstance(cfg.WEBHOOK_PUBLIC_URL);
        const status = await provider.connect();
        await getDb()
          .update(whatsappInstances)
          .set({
            status: status.state,
            qrBase64: status.qrBase64 ?? null,
            phone: status.phone ?? null,
            lastQrAt: status.qrBase64 ? new Date() : undefined,
            lastError: status.lastError ?? null,
            updatedAt: new Date(),
          });
        return {
          status: publicWhatsAppState(status.state),
          phone: status.phone ?? null,
          qr: status.qrBase64 ?? null,
          error: friendlyWhatsAppError(status.lastError),
        };
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        await getDb().update(whatsappInstances).set({ lastError: raw, updatedAt: new Date() });
        return reply.code(503).send({ error: friendlyWhatsAppError(raw), status: "ERROR" });
      }
    });
    r.post("/api/whatsapp/disconnect", async () => {
      await getWhatsAppProvider().disconnect();
      await getDb().update(whatsappInstances).set({ status: "DISCONNECTED", qrBase64: null, updatedAt: new Date() });
      return { ok: true, status: "DISCONNECTED" };
    });

    r.get("/api/templates", async () => ({ items: await getDb().select().from(notificationTemplates) }));
    r.patch("/api/templates/:id", async (req) => {
      const id = (req.params as { id: string }).id;
      const body = z
        .object({ bodyEn: z.string().optional(), bodyPt: z.string().optional(), enabled: z.boolean().optional() })
        .parse(req.body);
      const [row] = await getDb().update(notificationTemplates).set({ ...body, updatedAt: new Date() }).where(eq(notificationTemplates.id, id)).returning();
      return { template: row };
    });

    r.post("/api/users", { preHandler: requireAdmin }, async (req) => {
      const body = z
        .object({ email: z.string().email(), name: z.string(), password: z.string().min(10), role: z.enum(["ADMIN", "MANAGER", "BARBER"]) })
        .parse(req.body);
      const [row] = await getDb()
        .insert(users)
        .values({
          email: body.email.toLowerCase(),
          name: body.name,
          role: body.role,
          passwordHash: await hashPassword(body.password),
        })
        .returning();
      return { user: { id: row.id, email: row.email, name: row.name, role: row.role } };
    });
  });
}

function headerStr(v: string | string[] | undefined): string | undefined {
  if (!v) return undefined;
  return Array.isArray(v) ? v[0] : v;
}
