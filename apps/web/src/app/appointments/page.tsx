"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { api, customerName, fmtTime } from "@/lib/api";
import { Badge, Button, EmptyState, PageHeader, Select, Surface, Tabs } from "@/ui";
import { CreateAppointment } from "@/components/CreateAppointment";
import { AppointmentDrawer } from "@/components/AppointmentDrawer";

type Row = {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  source: string;
  customer: { id: string; displayName?: string | null; phone: string };
  service: { id: string; nameEn: string };
  barber: { id: string; displayName: string };
};

function AppointmentsInner() {
  const params = useSearchParams();
  const [tab, setTab] = useState("today");
  const [items, setItems] = useState<Row[]>([]);
  const [status, setStatus] = useState("");
  const [barberId, setBarberId] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [barbers, setBarbers] = useState<Array<{ id: string; displayName: string }>>([]);
  const [services, setServices] = useState<Array<{ id: string; nameEn: string }>>([]);
  const [selectedId, setSelectedId] = useState<string | null>(params.get("id"));
  const [create, setCreate] = useState(false);

  async function load() {
    const now = new Date();
    let from = new Date(now);
    let to = new Date(now);
    if (tab === "today") {
      from.setHours(0, 0, 0, 0);
      to.setHours(23, 59, 59, 999);
    } else if (tab === "upcoming") {
      to = new Date(now.getTime() + 14 * 86400000);
    } else {
      from = new Date(now.getTime() - 30 * 86400000);
      to = new Date(now.getTime() + 60 * 86400000);
    }
    const data = await api<{ items: Row[] }>(`/api/appointments?from=${from.toISOString()}&to=${to.toISOString()}`);
    setItems(data.items);
  }

  useEffect(() => {
    void api<{ items: Array<{ id: string; displayName: string }> }>("/api/barbers").then((d) => setBarbers(d.items));
    void api<{ items: Array<{ id: string; nameEn: string }> }>("/api/services").then((d) => setServices(d.items));
  }, []);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const shown = items.filter(
    (i) =>
      (!status || i.status === status) &&
      (!barberId || i.barber.id === barberId) &&
      (!serviceId || i.service.id === serviceId),
  );

  return (
    <div>
      <PageHeader title="Appointments" actions={<Button kind="gold" onClick={() => setCreate(true)}>New appointment</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs value={tab} onChange={setTab} items={[{ id: "today", label: "Today" }, { id: "upcoming", label: "Upcoming" }, { id: "all", label: "All" }]} />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-40">
          <option value="">Any status</option>
          {["PENDING", "CONFIRMED", "COMPLETED", "CANCELLED", "NO_SHOW"].map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </Select>
        <Select value={barberId} onChange={(e) => setBarberId(e.target.value)} className="w-40">
          <option value="">Any barber</option>
          {barbers.map((b) => (
            <option key={b.id} value={b.id}>{b.displayName}</option>
          ))}
        </Select>
        <Select value={serviceId} onChange={(e) => setServiceId(e.target.value)} className="w-44">
          <option value="">Any service</option>
          {services.map((s) => (
            <option key={s.id} value={s.id}>{s.nameEn}</option>
          ))}
        </Select>
      </div>
      <Surface>
        {shown.length === 0 ? (
          <EmptyState title="No appointments in this view." action={<Button onClick={() => setCreate(true)}>Create appointment</Button>} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-[var(--color-muted)]">
                <tr>
                  <th className="px-4 py-3">Time</th>
                  <th>Customer</th>
                  <th>Service</th>
                  <th>Barber</th>
                  <th>Status</th>
                  <th>Source</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className="border-t border-[var(--color-line)]">
                    <td className="px-4 py-3">{fmtTime(r.startsAt)}</td>
                    <td>{customerName(r.customer)}</td>
                    <td>{r.service.nameEn}</td>
                    <td>{r.barber.displayName}</td>
                    <td>
                      <Badge tone={r.status === "CANCELLED" ? "danger" : r.status === "COMPLETED" ? "ok" : "neutral"}>{r.status}</Badge>
                    </td>
                    <td className="text-[var(--color-muted)]">{r.source === "WHATSAPP" ? "WhatsApp AI" : r.source === "DASHBOARD" ? "Dashboard" : "Manual"}</td>
                    <td className="space-x-2 pr-4 text-right">
                      <button className="text-xs underline" onClick={() => setSelectedId(r.id)}>Open</button>
                      <button className="text-xs underline" onClick={() => void api(`/api/appointments/${r.id}/status`, { method: "POST", body: JSON.stringify({ status: "COMPLETED" }) }).then(load)}>Done</button>
                      <button className="text-xs underline" onClick={() => setSelectedId(r.id)}>Cancel</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Surface>
      <AppointmentDrawer id={selectedId} onClose={() => setSelectedId(null)} onChanged={() => void load()} />
      <CreateAppointment open={create} onClose={() => setCreate(false)} onCreated={() => void load()} />
    </div>
  );
}

export default function AppointmentsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-[var(--color-muted)]">Loading appointments…</div>}>
      <AppointmentsInner />
    </Suspense>
  );
}
