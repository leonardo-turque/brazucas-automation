import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { aiSettings, barberHours, barbers, businessHours, businessSettings, services, whatsappInstances } from "../db/schema.js";
import { loadConfig } from "../config.js";
import { getWhatsAppProvider } from "../whatsapp/provider.js";

export type Readiness = {
  items: Array<{ id: string; label: string; ok: boolean; detail: string }>;
  autoBookingReady: boolean;
  autoRepliesReady: boolean;
};

export async function computeReadiness(): Promise<Readiness> {
  const db = getDb();
  const cfg = loadConfig();
  const [wa] = await db.select().from(whatsappInstances).limit(1);
  let waConnected = wa?.status === "CONNECTED";
  try {
    const live = await getWhatsAppProvider().getStatus();
    waConnected = live.state === "CONNECTED";
  } catch {
    waConnected = false;
  }
  const [ai] = await db.select().from(aiSettings).limit(1);
  const [biz] = await db.select().from(businessSettings).limit(1);
  const hours = await db.select().from(businessHours);
  const activeServices = await db.select().from(services).where(eq(services.enabled, true));
  const timed = activeServices.filter((s) => s.durationMinutes && s.durationStatus === "VERIFIED" && s.bookable);
  const team = await db.select().from(barbers).where(and(eq(barbers.active, true), eq(barbers.bookable, true)));
  let barberSchedule = false;
  if (team[0]) {
    const bh = await db.select().from(barberHours).where(eq(barberHours.barberId, team[0].id));
    barberSchedule = bh.some((h) => !h.closed);
  }
  const items = [
    {
      id: "whatsapp_connected",
      label: "WhatsApp connected",
      ok: waConnected,
      detail: waConnected ? "Connected" : "Connect WhatsApp to receive customers",
    },
    {
      id: "ai_configured",
      label: "AI receptionist",
      ok: Boolean(cfg.AI_API_KEY) && Boolean(ai?.enabled),
      detail: ai?.enabled ? (cfg.AI_API_KEY ? "Ready" : "Assistant setup is incomplete on the server") : "Turned off in Settings",
    },
    {
      id: "business_hours",
      label: "Business hours configured",
      ok: hours.some((h) => !h.closed && h.opensAt && h.closesAt),
      detail: hours.length ? `${hours.filter((h) => !h.closed).length} open days` : "no hours",
    },
    {
      id: "active_service",
      label: "At least one active service",
      ok: activeServices.length > 0,
      detail: `${activeServices.length} enabled`,
    },
    {
      id: "service_durations",
      label: "Service durations configured",
      ok: timed.length > 0,
      detail:
        timed.length > 0
          ? `${timed.length} bookable services with verified duration`
          : "Durations need owner confirmation before automated booking can be enabled.",
    },
    {
      id: "active_barber",
      label: "At least one active barber",
      ok: team.length > 0,
      detail: team.map((b) => b.displayName).join(", ") || "none",
    },
    {
      id: "barber_schedule",
      label: "Barber schedule configured",
      ok: barberSchedule,
      detail: barberSchedule ? "working hours present" : "add working hours for a barber",
    },
  ];
  const autoBookingReady = items.every((i) => i.ok) && Boolean(biz?.autoBookingEnabled);
  const autoRepliesReady = Boolean(ai?.enabled && ai.repliesEnabled);
  return { items, autoBookingReady, autoRepliesReady };
}
