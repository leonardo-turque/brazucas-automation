"use client";

import { useEffect, useState } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "@/lib/api";
import { MetricCard, PageHeader, Surface, Tabs } from "@/ui";

type Report = {
  appointments: {
    total: number; completed: number; cancelled: number; noShow: number; upcoming: number;
    overTime: Array<{ day: string; c: number }>;
    byService: Array<{ name: string; value: number }>;
    byBarber: Array<{ name: string; value: number }>;
    byWeekday: Array<{ name: string; value: number }>;
    byHour: Array<{ name: string; value: number }>;
  };
  whatsapp: {
    conversations: number; messagesReceived: number; messagesSent: number; newContacts: number; returningCustomers: number;
    volume: Array<{ day: string; c: number }>;
    busyHours: Array<{ hour: string; c: number }>;
    languages: Array<{ name: string; value: number }>;
  };
  ai: {
    handledConversations: number; humanHandoffs: number; conversions: number; avgResponseMs: number | null; coverage: number; knowledgeMisses: number; errors: number;
  };
  funnel: Array<{ id: string; label: string; value: number }>;
};

export default function AnalyticsPage() {
  const [range, setRange] = useState("30d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [data, setData] = useState<Report | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    setErr("");
    setData(null);
    const qs = range === "custom" && from && to
      ? `from=${from}&to=${to}`
      : `range=${range === "custom" ? "30d" : range}`;
    void api<Report>(`/api/analytics/report?${qs}`)
      .then(setData)
      .catch((e) => setErr(e instanceof Error ? e.message : "Could not load analytics"));
  }, [range, from, to]);

  return (
    <div>
      <PageHeader title="Analytics" subtitle="Real numbers from this shop — empty charts stay empty." />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Tabs value={range} onChange={setRange} items={[{ id: "7d", label: "7 days" }, { id: "30d", label: "30 days" }, { id: "90d", label: "90 days" }, { id: "custom", label: "Custom" }]} />
        {range === "custom" ? (
          <>
            <input className="h-10 rounded-lg border border-[var(--color-line-strong)] px-3 text-sm" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input className="h-10 rounded-lg border border-[var(--color-line-strong)] px-3 text-sm" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </>
        ) : null}
      </div>
      {err ? <p className="text-sm text-[var(--color-danger)]">{err}</p> : null}
      {!data && !err ? <p className="text-sm text-[var(--color-muted)]">Loading…</p> : null}
      {data ? (
        <>
          <div className="mb-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <MetricCard label="Appointments" value={data.appointments.total} />
            <MetricCard label="Completed" value={data.appointments.completed} />
            <MetricCard label="Cancelled" value={data.appointments.cancelled} />
            <MetricCard label="No-show" value={data.appointments.noShow} />
            <MetricCard label="Upcoming" value={data.appointments.upcoming} />
          </div>
          <Chart title="Appointments over time" data={data.appointments.overTime.map((d) => ({ name: d.day, value: d.c }))} />
          <div className="mb-8 grid gap-4 lg:grid-cols-2">
            <Chart title="By service" data={data.appointments.byService} />
            <Chart title="By barber" data={data.appointments.byBarber} />
            <Chart title="By weekday" data={data.appointments.byWeekday} />
            <Chart title="By hour" data={data.appointments.byHour} />
          </div>
          <h2 className="mb-3 font-display text-2xl">WhatsApp</h2>
          <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
            <MetricCard label="Conversations" value={data.whatsapp.conversations} />
            <MetricCard label="Received" value={data.whatsapp.messagesReceived} />
            <MetricCard label="Sent" value={data.whatsapp.messagesSent} />
            <MetricCard label="New contacts" value={data.whatsapp.newContacts} />
            <MetricCard label="Returning" value={data.whatsapp.returningCustomers} />
          </div>
          <div className="mb-8 grid gap-4 lg:grid-cols-2">
            <Chart title="Conversation volume" data={data.whatsapp.volume.map((d) => ({ name: d.day, value: d.c }))} />
            <Chart title="Busy hours" data={data.whatsapp.busyHours.map((d) => ({ name: d.hour, value: d.c }))} />
            <Chart title="Language" data={data.whatsapp.languages} />
          </div>
          <h2 className="mb-3 font-display text-2xl">Assistant</h2>
          <div className="mb-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <MetricCard label="AI handled" value={data.ai.handledConversations} />
            <MetricCard label="Handoffs" value={data.ai.humanHandoffs} />
            <MetricCard label="Bookings from AI" value={data.ai.conversions} />
            <MetricCard label="Coverage" value={`${data.ai.coverage}%`} />
          </div>
          <Surface className="mb-8 p-5">
            <div className="mb-3 font-display text-xl">Conversion funnel</div>
            <ol className="space-y-2">
              {data.funnel.map((f, i) => (
                <li key={f.id} className="flex items-center gap-3 text-sm">
                  <span className="w-6 text-[var(--color-muted)]">{i + 1}</span>
                  <span className="flex-1">{f.label}</span>
                  <strong>{f.value}</strong>
                </li>
              ))}
            </ol>
          </Surface>
        </>
      ) : null}
    </div>
  );
}

function Chart({ title, data }: { title: string; data: Array<{ name: string; value: number }> }) {
  return (
    <Surface className="mb-4 p-5">
      <div className="mb-3 font-display text-xl">{title}</div>
      {data.length === 0 ? <p className="text-sm text-[var(--color-muted)]">No data in this range.</p> : (
        <div className="h-48">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data}>
              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
              <YAxis allowDecimals={false} width={28} />
              <Tooltip />
              <Bar dataKey="value" fill="#b08d3e" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Surface>
  );
}
