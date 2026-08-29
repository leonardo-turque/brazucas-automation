"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { api, customerName, fmtClock } from "@/lib/api";
import { subscribeRealtime } from "@/lib/realtime";
import { Badge, Button, EmptyState, MetricCard, PageHeader, Skeleton, Surface } from "@/ui";
import { CreateAppointment } from "@/components/CreateAppointment";
import { AppointmentDrawer } from "@/components/AppointmentDrawer";

type Overview = {
  greeting: string;
  dateLabel: string;
  metrics: {
    appointmentsToday: number;
    customersToday: number;
    newCustomers: number;
    unreadConversations: number;
    aiConversations: number;
    humanTakeovers: number;
    bookingsFromWhatsapp: number;
    cancellations: number;
  };
  ai: { handledShare: number; handoffShare: number; conversion: number; avgResponseMs: number | null; coverage: number; bookings: number };
  timeline: Array<{
    id: string;
    startsAt: string;
    status: string;
    customer: { id: string; name: string | null; phone: string };
    service: { name: string };
    barber: { name: string };
    conversationId: string | null;
  }>;
  charts: { appointments: Array<{ day: string; c: number }>; conversations: Array<{ day: string; c: number }> };
  readiness: { autoBookingReady: boolean; items: Array<{ id: string; label: string; ok: boolean; detail: string }> } | null;
};

export default function OverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [create, setCreate] = useState(false);
  const [err, setErr] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  async function load() {
    try {
      setData(await api<Overview>("/api/desk/overview"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load");
    }
  }

  useEffect(() => {
    void load();
    return subscribeRealtime((ev) => {
      if (ev === "appointment.changed" || ev === "message.new" || ev === "whatsapp.status") void load();
    });
  }, []);

  if (err) {
    return (
      <EmptyState title="Couldn't load today" body={err} action={<Button onClick={() => void load()}>Retry</Button>} />
    );
  }
  if (!data) {
    return (
      <div className="grid gap-4 sm:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-28" />
        ))}
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title={`${data.greeting}.`}
        subtitle={data.dateLabel}
        actions={
          <div className="flex gap-2">
            <Button kind="gold" onClick={() => setCreate(true)}>
              New appointment
            </Button>
            <Link href="/inbox">
              <Button kind="ghost">Open inbox</Button>
            </Link>
          </div>
        }
      />
      {data.readiness ? (
        <Surface className="mb-6 p-5">
          <div className="font-display text-xl">Finish setup</div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {data.readiness.items.map((i) => (
              <div key={i.id} className="flex items-start gap-2 text-sm">
                <Badge tone={i.ok ? "ok" : "warn"}>{i.ok ? "Ready" : "Needs work"}</Badge>
                <div>
                  <div>{i.label}</div>
                  <div className="text-xs text-[var(--color-muted)]">{i.detail}</div>
                </div>
              </div>
            ))}
          </div>
        </Surface>
      ) : null}
      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Appointments today" value={data.metrics.appointmentsToday} />
        <MetricCard label="Customers today" value={data.metrics.customersToday} />
        <MetricCard label="New customers" value={data.metrics.newCustomers} />
        <MetricCard label="Unread conversations" value={data.metrics.unreadConversations} />
      </div>
      <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="AI conversations" value={data.metrics.aiConversations} />
        <MetricCard label="Human takeovers" value={data.metrics.humanTakeovers} />
        <MetricCard label="Bookings from WhatsApp" value={data.metrics.bookingsFromWhatsapp} />
        <MetricCard label="Cancellations" value={data.metrics.cancellations} />
      </div>
      <div className="mb-6 grid gap-4 lg:grid-cols-3">
        <Surface className="p-5 lg:col-span-2">
          <div className="mb-4 font-display text-2xl">Today</div>
          {data.timeline.length === 0 ? (
            <EmptyState title="No appointments yet today." action={<Button onClick={() => setCreate(true)}>Create appointment</Button>} />
          ) : (
            <ul className="divide-y divide-[var(--color-line)]">
              {data.timeline.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="w-16 text-sm font-medium">{fmtClock(a.startsAt)}</div>
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{customerName(a.customer)}</div>
                    <div className="text-xs text-[var(--color-muted)]">
                      {a.service.name} · {a.barber.name}
                    </div>
                  </div>
                  <Badge tone={a.status === "CONFIRMED" ? "ok" : a.status === "CANCELLED" ? "danger" : "neutral"}>{a.status}</Badge>
                  <div className="flex flex-wrap gap-2">
                    <Link href={`/customers/${a.customer.id}`} className="text-xs underline">Customer</Link>
                    {a.conversationId ? (
                      <Link href={`/inbox?c=${a.conversationId}`} className="text-xs underline">Chat</Link>
                    ) : null}
                    <button className="text-xs underline" onClick={() => setOpenId(a.id)}>Reschedule</button>
                    <button
                      className="text-xs underline"
                      onClick={() => void api(`/api/appointments/${a.id}/status`, { method: "POST", body: JSON.stringify({ status: "COMPLETED" }) }).then(load)}
                    >
                      Done
                    </button>
                    <button
                      className="text-xs underline"
                      onClick={() => void api(`/api/appointments/${a.id}/cancel`, { method: "POST", body: JSON.stringify({}) }).then(load)}
                    >
                      Cancel
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Surface>
        <Surface className="p-5">
          <div className="mb-4 font-display text-2xl">Assistant</div>
          <div className="space-y-4">
            <div>
              <div className="font-display text-4xl">{data.ai.handledShare}%</div>
              <div className="text-sm text-[var(--color-muted)]">of conversations handled by the assistant</div>
            </div>
            <div className="text-sm">
              Human takeover <strong>{data.ai.handoffShare}%</strong>
            </div>
            <div className="text-sm">
              WhatsApp → booking <strong>{data.ai.conversion}%</strong>
            </div>
            <div className="text-sm text-[var(--color-muted)]">
              Avg reply {data.ai.avgResponseMs && data.ai.avgResponseMs >= 1000 ? `${Math.round(data.ai.avgResponseMs / 1000)}s` : data.ai.avgResponseMs ? `${Math.round(data.ai.avgResponseMs)}ms` : "—"}
            </div>
          </div>
        </Surface>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <ChartBlock title="Appointments · 7 days" data={data.charts.appointments} />
        <ChartBlock title="Conversations · 7 days" data={data.charts.conversations} />
      </div>
      <CreateAppointment open={create} onClose={() => setCreate(false)} onCreated={() => void load()} />
      <AppointmentDrawer id={openId} onClose={() => setOpenId(null)} onChanged={() => void load()} />
    </div>
  );
}

function ChartBlock({ title, data }: { title: string; data: Array<{ day: string; c: number }> }) {
  return (
    <Surface className="p-5">
      <div className="mb-3 font-display text-xl">{title}</div>
      {data.length === 0 ? (
        <p className="text-sm text-[var(--color-muted)]">Nothing to chart yet — empty is honest.</p>
      ) : (
        <div className="h-40">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data}>
              <XAxis dataKey="day" hide />
              <Tooltip />
              <Area type="monotone" dataKey="c" stroke="#b08d3e" fill="rgba(176,141,62,0.18)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </Surface>
  );
}
