import { and, desc, eq, isNull } from "drizzle-orm";
import { DateTime } from "luxon";
import { z } from "zod";
import { getDb, getSql } from "../db/client.js";
import {
  appointments,
  barbers,
  barberServices,
  businessHours,
  businessSettings,
  customers,
  services,
} from "../db/schema.js";
import { knowledgeAsData, searchKnowledge } from "../knowledge/retrieve.js";
import { DEFAULT_TZ, formatSlot, nowInZone, parseWhen } from "../lib/datetime.js";
import { computeReadiness } from "../readiness/index.js";
import { cancelAppointmentSafe, createAppointmentSafe, getAvailableSlots, rescheduleAppointmentSafe } from "../scheduling/booking.js";
import { shopOpenInterval } from "../scheduling/engine.js";
import { recordAiEvent } from "../ops/ai-events.js";
import { notifyOwner } from "../ops/notifications.js";
import type { ToolSpec } from "./provider.js";

export type ToolContext = {
  customerId: string;
  conversationId: string;
  locale: "en" | "pt";
  toolCallId?: string;
};

export const toolSpecs: ToolSpec[] = [
  {
    type: "function",
    function: {
      name: "get_business_information",
      description: "Get shop name, address, phone, maps, social, timezone, and booking-readiness flags.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_services",
      description: "List services. Prices and durations may be unconfirmed.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_service_details",
      description: "Details for one service by id or slug or name.",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_barbers",
      description: "List active barbers.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_opening_hours",
      description: "Weekly opening hours and whether the shop is open right now.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_available_slots",
      description: "Real available appointment starts for a service. Dates are America/Los_Angeles.",
      parameters: {
        type: "object",
        properties: {
          service_query: { type: "string" },
          when_text: { type: "string", description: "Natural language like tomorrow afternoon, Friday at 4" },
          barber_id: { type: "string" },
          limit: { type: "number" },
        },
        required: ["service_query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "create_appointment",
      description: "Create an appointment after the customer confirmed a specific slot. Requires automated booking to be enabled.",
      parameters: {
        type: "object",
        properties: {
          service_id: { type: "string" },
          barber_id: { type: "string" },
          starts_at_iso: { type: "string", description: "ISO timestamp" },
          notes: { type: "string" },
        },
        required: ["service_id", "starts_at_iso"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "reschedule_appointment",
      description: "Move an existing future appointment.",
      parameters: {
        type: "object",
        properties: {
          appointment_id: { type: "string" },
          starts_at_iso: { type: "string" },
        },
        required: ["appointment_id", "starts_at_iso"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cancel_appointment",
      description: "Cancel a future appointment.",
      parameters: {
        type: "object",
        properties: {
          appointment_id: { type: "string" },
          note: { type: "string" },
        },
        required: ["appointment_id"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_customer_appointments",
      description: "This customer's upcoming and recent appointments.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "get_customer_profile",
      description: "This customer's profile (never other customers).",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "update_customer_profile",
      description: "Update preferred name, language, or notes the customer volunteered.",
      parameters: {
        type: "object",
        properties: {
          preferred_name: { type: "string" },
          preferred_language: { type: "string", enum: ["en", "pt"] },
        },
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_knowledge",
      description: "Search shop FAQs, policies, location, parking, payments. Returns confirmation status. Do not invent beyond this.",
      parameters: {
        type: "object",
        properties: { query: { type: "string" } },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "request_human_assistance",
      description: "Escalate to a human. Use for complaints, disputes, missing facts, or explicit requests.",
      parameters: {
        type: "object",
        properties: {
          reason: { type: "string" },
          summary: { type: "string" },
        },
        required: ["reason"],
      },
    },
  },
];

async function resolveService(query: string) {
  const db = getDb();
  const all = await db.select().from(services).where(eq(services.enabled, true));
  const q = query.toLowerCase();
  return (
    all.find((s) => s.id === query) ??
    all.find((s) => s.slug === q) ??
    all.find((s) => s.nameEn.toLowerCase() === q || s.namePt.toLowerCase() === q) ??
    all.find((s) => s.nameEn.toLowerCase().includes(q) || s.namePt.toLowerCase().includes(q) || s.slug.includes(q.replace(/\s+/g, "-")))
  );
}

function publicService(s: typeof services.$inferSelect, locale: "en" | "pt") {
  return {
    id: s.id,
    name: locale === "pt" ? s.namePt : s.nameEn,
    description: locale === "pt" ? s.descriptionPt : s.descriptionEn,
    durationMinutes: s.durationMinutes,
    durationStatus: s.durationStatus,
    priceCents: s.priceCents,
    priceStatus: s.priceStatus,
    bookable: s.bookable && Boolean(s.durationMinutes),
    note:
      s.priceStatus !== "VERIFIED"
        ? "Price is not an official published menu price."
        : undefined,
  };
}

export async function executeTool(name: string, rawArgs: unknown, ctx: ToolContext): Promise<unknown> {
  const db = getDb();
  const args = (rawArgs ?? {}) as Record<string, unknown>;

  switch (name) {
    case "get_business_information": {
      const [biz] = await db.select().from(businessSettings).limit(1);
      const ready = await computeReadiness();
      return {
        name: biz?.legalName,
        address: [biz?.addressStreet, biz?.addressCity, biz?.addressRegion, biz?.addressPostal].filter(Boolean).join(", "),
        phone: biz?.phoneDisplay,
        instagram: biz?.instagram,
        facebook: biz?.facebook,
        maps: biz?.googleMapsUrl,
        timezone: biz?.timezone,
        autoBookingEnabled: ready.autoBookingReady,
        missing: ready.items.filter((i) => !i.ok).map((i) => i.detail),
      };
    }
    case "get_services": {
      const rows = await db.select().from(services).where(and(eq(services.enabled, true), isNull(services.archivedAt)));
      return rows.map((s) => publicService(s, ctx.locale));
    }
    case "get_service_details": {
      const q = z.string().parse(args.query);
      const s = await resolveService(q);
      if (!s) return { found: false, note: "Unknown service. Use get_services." };
      return { found: true, service: publicService(s, ctx.locale) };
    }
    case "get_barbers": {
      const rows = await db.select().from(barbers).where(eq(barbers.active, true));
      return rows.map((b) => ({ id: b.id, name: b.displayName, bookable: b.bookable }));
    }
    case "get_opening_hours": {
      const [biz] = await db.select().from(businessSettings).limit(1);
      const hours = await db.select().from(businessHours);
      const tz = biz?.timezone || DEFAULT_TZ;
      const now = nowInZone(tz);
      const open = shopOpenInterval(
        now,
        hours.map((h) => ({ weekday: h.weekday, closed: h.closed, opensAt: h.opensAt, closesAt: h.closesAt })),
        [],
        [],
      );
      return {
        timezone: tz,
        source: "Google Maps hours as confirmed in business settings. MapQuest may differ.",
        weekly: hours
          .sort((a, b) => a.weekday - b.weekday)
          .map((h) => ({
            weekday: h.weekday,
            closed: h.closed,
            opensAt: h.opensAt,
            closesAt: h.closesAt,
          })),
        openNow: Boolean(open && now >= open.start && now < open.end),
      };
    }
    case "get_available_slots": {
      const serviceQuery = z.string().parse(args.service_query);
      const service = await resolveService(serviceQuery);
      if (!service) return { ok: false, reason: "unknown_service" };
      if (!service.durationMinutes) {
        return {
          ok: false,
          reason: "duration_unconfirmed",
          message: "Service durations need confirmation before automated booking can be enabled.",
        };
      }
      const team = await db.select().from(barbers).where(eq(barbers.active, true));
      let barberId = typeof args.barber_id === "string" ? args.barber_id : team[0]?.id;
      if (!barberId) return { ok: false, reason: "no_barber" };
      const link = await db
        .select()
        .from(barberServices)
        .where(and(eq(barberServices.barberId, barberId), eq(barberServices.serviceId, service.id)));
      if (link[0] === undefined && team[0]) barberId = team[0].id;
      const whenText = typeof args.when_text === "string" ? args.when_text : "this week";
      const parsed = parseWhen(whenText) ?? {
        start: nowInZone(),
        end: nowInZone().plus({ days: 7 }),
        kind: "window" as const,
        confidence: "low" as const,
        label: "week",
      };
      const from = parsed.start.startOf("day");
      const to = (parsed.end ?? parsed.start.endOf("day")).plus({ days: parsed.kind === "day" || parsed.kind === "window" ? 0 : 2 });
      const result = await getAvailableSlots({
        barberId,
        serviceId: service.id,
        from: from.toUTC().toJSDate(),
        to: to.toUTC().toJSDate(),
      });
      const limit = typeof args.limit === "number" ? args.limit : 6;
      const slots = result.slots.slice(0, limit).map((d) => {
        const dt = DateTime.fromJSDate(d, { zone: "utc" }).setZone(DEFAULT_TZ);
        return { startsAtIso: dt.toUTC().toISO(), display: formatSlot(dt, ctx.locale) };
      });
      await recordAiEvent({
        type: "availability_checked",
        conversationId: ctx.conversationId,
        customerId: ctx.customerId,
        payload: { serviceId: service.id, whenText, ok: result.ok, offered: slots.length },
      });
      if (slots.length) {
        await recordAiEvent({
          type: "slot_offered",
          conversationId: ctx.conversationId,
          customerId: ctx.customerId,
          payload: { slots: slots.map((s) => s.display) },
        });
      }
      return {
        ok: result.ok,
        reason: result.reason,
        serviceId: service.id,
        barberId,
        slots,
      };
    }
    case "create_appointment": {
      const ready = await computeReadiness();
      if (!ready.autoBookingReady) {
        return {
          ok: false,
          reason: "auto_booking_disabled",
          message: "Collect the request and escalate. Do not promise a locked time.",
        };
      }
      const serviceId = z.string().parse(args.service_id);
      const starts = z.string().parse(args.starts_at_iso);
      const team = await db.select().from(barbers).where(eq(barbers.active, true));
      const barberId = typeof args.barber_id === "string" ? args.barber_id : team[0]?.id;
      if (!barberId) return { ok: false, reason: "no_barber" };
      const idempotencyKey = `create:${ctx.conversationId}:${ctx.toolCallId ?? starts}`;
      const result = await createAppointmentSafe({
        customerId: ctx.customerId,
        serviceId,
        barberId,
        startsAt: new Date(starts),
        source: "WHATSAPP",
        conversationId: ctx.conversationId,
        notes: typeof args.notes === "string" ? args.notes : undefined,
        idempotencyKey,
      });
      if (!result.ok) return result;
      const dt = DateTime.fromJSDate(result.appointment.startsAt, { zone: "utc" }).setZone(DEFAULT_TZ);
      if (result.created) {
        const { enqueueRemindersForAppointment } = await import("../jobs/reminders.js");
        await enqueueRemindersForAppointment(result.appointment.id);
        await recordAiEvent({
          type: "appointment_created",
          conversationId: ctx.conversationId,
          customerId: ctx.customerId,
          appointmentId: result.appointment.id,
        });
        await notifyOwner({
          type: "appointment_created",
          title: "New appointment",
          body: `A WhatsApp booking was confirmed for ${formatSlot(dt, "en")}.`,
          entityType: "appointment",
          entityId: result.appointment.id,
        });
      }
      return {
        ok: true,
        created: result.created,
        appointmentId: result.appointment.id,
        when: formatSlot(dt, ctx.locale),
      };
    }
    case "reschedule_appointment": {
      const [biz] = await db.select().from(businessSettings).limit(1);
      if (!biz?.autoRescheduleEnabled || !biz.allowRescheduleWhatsapp) {
        return { ok: false, reason: "reschedule_disabled", message: "Collect a new time and escalate." };
      }
      const appointmentId = z.string().parse(args.appointment_id);
      const [appt] = await db.select().from(appointments).where(eq(appointments.id, appointmentId)).limit(1);
      if (!appt || appt.customerId !== ctx.customerId) return { ok: false, reason: "not_found" };
      const result = await rescheduleAppointmentSafe({
        appointmentId,
        startsAt: new Date(z.string().parse(args.starts_at_iso)),
      });
      return result.ok
        ? { ok: true, appointmentId: result.appointment.id }
        : result;
    }
    case "cancel_appointment": {
      const [biz] = await db.select().from(businessSettings).limit(1);
      if (!biz?.autoCancelEnabled || !biz.allowCancelWhatsapp) {
        return { ok: false, reason: "cancel_disabled", message: "Collect the request and escalate." };
      }
      const appointmentId = z.string().parse(args.appointment_id);
      const [appt] = await db.select().from(appointments).where(eq(appointments.id, appointmentId)).limit(1);
      if (!appt || appt.customerId !== ctx.customerId) return { ok: false, reason: "not_found" };
      const result = await cancelAppointmentSafe({
        appointmentId,
        note: typeof args.note === "string" ? args.note : undefined,
        viaWhatsapp: true,
      });
      return result.ok ? { ok: true, status: result.appointment.status } : result;
    }
    case "get_customer_appointments": {
      const rows = await db
        .select()
        .from(appointments)
        .where(eq(appointments.customerId, ctx.customerId))
        .orderBy(desc(appointments.startsAt))
        .limit(10);
      return rows.map((a) => ({
        id: a.id,
        status: a.status,
        startsAt: a.startsAt.toISOString(),
        display: formatSlot(DateTime.fromJSDate(a.startsAt, { zone: "utc" }).setZone(DEFAULT_TZ), ctx.locale),
        serviceId: a.serviceId,
        barberId: a.barberId,
      }));
    }
    case "get_customer_profile": {
      const [c] = await db.select().from(customers).where(eq(customers.id, ctx.customerId)).limit(1);
      if (!c) return { found: false };
      return {
        preferredName: c.preferredName ?? c.displayName,
        language: c.preferredLanguage,
        visitCount: c.visitCount,
        notes: c.notes,
      };
    }
    case "update_customer_profile": {
      const patch: Partial<typeof customers.$inferInsert> = { updatedAt: new Date() };
      if (typeof args.preferred_name === "string") patch.preferredName = args.preferred_name.slice(0, 80);
      if (args.preferred_language === "en" || args.preferred_language === "pt") {
        patch.preferredLanguage = args.preferred_language;
      }
      await db.update(customers).set(patch).where(eq(customers.id, ctx.customerId));
      return { ok: true };
    }
    case "search_knowledge": {
      const query = z.string().parse(args.query);
      const rows = await searchKnowledge(query, { includeInternal: false, limit: 5 });
      if (!rows.length) {
        await recordAiEvent({
          type: "knowledge_miss",
          conversationId: ctx.conversationId,
          customerId: ctx.customerId,
          payload: { query: query.slice(0, 180) },
        });
        const [biz] = await db.select().from(businessSettings).limit(1);
        if (biz?.escalateUnknown) {
          await notifyOwner({
            type: "unknown_question",
            title: "Assistant could not answer",
            body: "A customer asked something that is not in Business Knowledge.",
            entityType: "conversation",
            entityId: ctx.conversationId,
          });
        }
      }
      return {
        matches: knowledgeAsData(rows, ctx.locale),
        reminder: "If confirmation is UNCONFIRMED or NEEDS_CONFIRMATION, do not present it as a shop fact.",
      };
    }
    case "request_human_assistance": {
      const reason = z.string().parse(args.reason);
      const summary = typeof args.summary === "string" ? args.summary : reason;
      await getSql()`
        UPDATE conversations
        SET state = 'WAITING_FOR_HUMAN',
            handoff_reason = ${reason.slice(0, 180)},
            updated_at = now()
        WHERE id = ${ctx.conversationId} AND state = 'AI_ACTIVE'
      `;
      await recordAiEvent({
        type: "handoff_requested",
        conversationId: ctx.conversationId,
        customerId: ctx.customerId,
        payload: { reason, summary },
      });
      await notifyOwner({
        type: "human_requested",
        title: "Customer asked for a person",
        body: summary.slice(0, 240),
        entityType: "conversation",
        entityId: ctx.conversationId,
      });
      return { ok: true, escalated: true, summary };
    }
    default:
      return { ok: false, reason: "unknown_tool" };
  }
}
