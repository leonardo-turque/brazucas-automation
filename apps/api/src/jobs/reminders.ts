import { and, eq, lte } from "drizzle-orm";
import { DateTime } from "luxon";
import { getDb } from "../db/client.js";
import {
  appointments,
  customers,
  notificationJobs,
  notificationTemplates,
  businessSettings,
} from "../db/schema.js";
import { sendOutbound } from "../conversation/pipeline.js";
import { log } from "../lib/logger.js";
import { DEFAULT_TZ, formatSlot } from "../lib/datetime.js";

export async function enqueueRemindersForAppointment(appointmentId: string) {
  const db = getDb();
  const [appt] = await db.select().from(appointments).where(eq(appointments.id, appointmentId)).limit(1);
  const [biz] = await db.select().from(businessSettings).limit(1);
  if (!appt || !biz) return;
  if (!["PENDING", "CONFIRMED"].includes(appt.status)) return;
  const jobs: Array<{ type: string; when: Date }> = [];
  if (biz.reminder24hEnabled) {
    jobs.push({ type: "reminder-24h", when: DateTime.fromJSDate(appt.startsAt, { zone: "utc" }).minus({ hours: 24 }).toJSDate() });
  }
  if (biz.reminder2hEnabled) {
    jobs.push({ type: "reminder-2h", when: DateTime.fromJSDate(appt.startsAt, { zone: "utc" }).minus({ hours: 2 }).toJSDate() });
  }
  for (const j of jobs) {
    if (j.when.getTime() <= Date.now()) continue;
    await db
      .insert(notificationJobs)
      .values({
        type: j.type,
        appointmentId: appt.id,
        customerId: appt.customerId,
        scheduledFor: j.when,
        payload: {},
      })
      .onConflictDoNothing();
  }
}

export async function enqueueFollowupForAppointment(appointmentId: string) {
  const db = getDb();
  const [appt] = await db.select().from(appointments).where(eq(appointments.id, appointmentId)).limit(1);
  const [biz] = await db.select().from(businessSettings).limit(1);
  if (!appt || !biz?.followupEnabled) return;
  await db
    .insert(notificationJobs)
    .values({
      type: "followup-thanks",
      appointmentId: appt.id,
      customerId: appt.customerId,
      scheduledFor: new Date(Date.now() + 30 * 60_000),
      payload: {},
    })
    .onConflictDoNothing();
}

function renderTemplate(body: string, vars: Record<string, string>) {
  return body.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
}

export async function processDueJobs() {
  const db = getDb();
  const due = await db
    .select()
    .from(notificationJobs)
    .where(and(eq(notificationJobs.status, "PENDING"), lte(notificationJobs.scheduledFor, new Date())))
    .limit(20);
  for (const job of due) {
    await db.update(notificationJobs).set({ status: "PROCESSING", attempts: job.attempts + 1 }).where(eq(notificationJobs.id, job.id));
    try {
      if (job.appointmentId) {
        const [appt] = await db.select().from(appointments).where(eq(appointments.id, job.appointmentId)).limit(1);
        if (!appt) {
          await db.update(notificationJobs).set({ status: "SKIPPED" }).where(eq(notificationJobs.id, job.id));
          continue;
        }
        if (job.type.startsWith("followup")) {
          if (appt.status !== "COMPLETED") {
            await db.update(notificationJobs).set({ status: "SKIPPED" }).where(eq(notificationJobs.id, job.id));
            continue;
          }
        } else if (!["PENDING", "CONFIRMED"].includes(appt.status)) {
          await db.update(notificationJobs).set({ status: "SKIPPED" }).where(eq(notificationJobs.id, job.id));
          continue;
        }
        const [customer] = await db.select().from(customers).where(eq(customers.id, appt.customerId)).limit(1);
        const [tpl] = await db.select().from(notificationTemplates).where(eq(notificationTemplates.slug, job.type)).limit(1);
        const [biz] = await db.select().from(businessSettings).limit(1);
        if (!customer || !tpl?.enabled) {
          await db.update(notificationJobs).set({ status: "SKIPPED" }).where(eq(notificationJobs.id, job.id));
          continue;
        }
        const locale = (customer.preferredLanguage === "pt" ? "pt" : "en") as "en" | "pt";
        const when = formatSlot(DateTime.fromJSDate(appt.startsAt, { zone: "utc" }).setZone(biz?.timezone || DEFAULT_TZ), locale);
        const name = customer.preferredName || customer.displayName || (locale === "pt" ? "aí" : "there");
        const body = renderTemplate(locale === "pt" ? tpl.bodyPt : tpl.bodyEn, {
          name,
          time: when,
          reviewUrl: biz?.googleReviewUrl ?? "",
        });
        const { conversations } = await import("../db/schema.js");
        const [conv] = await db.select().from(conversations).where(eq(conversations.customerId, customer.id)).limit(1);
        if (conv) {
          await sendOutbound({
            conversationId: conv.id,
            customerId: customer.id,
            text: body,
            aiGenerated: true,
            model: "template:" + job.type,
          });
        }
      }
      await db.update(notificationJobs).set({ status: "SENT", sentAt: new Date() }).where(eq(notificationJobs.id, job.id));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.error("notification_job_failed", { error: message, jobId: job.id });
      await db
        .update(notificationJobs)
        .set({ status: job.attempts >= 5 ? "FAILED" : "PENDING", lastError: message })
        .where(eq(notificationJobs.id, job.id));
    }
  }
}

let timer: ReturnType<typeof setInterval> | null = null;

export function startJobLoop() {
  if (timer) return;
  timer = setInterval(() => {
    void processDueJobs();
  }, 60_000);
}

export function stopJobLoop() {
  if (timer) clearInterval(timer);
  timer = null;
}
