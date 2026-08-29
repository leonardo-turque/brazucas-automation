"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { api, customerName, fmtTime } from "@/lib/api";
import { Badge, Button, EmptyState, PageHeader, Surface, Textarea } from "@/ui";
import { CreateAppointment } from "@/components/CreateAppointment";

export default function CustomerProfilePage() {
  const { id } = useParams<{ id: string }>();
  const [data, setData] = useState<{
    customer: { id: string; phone: string; displayName: string | null; preferredName: string | null; preferredLanguage: string; notes: string | null };
    appointments: Array<{ id: string; startsAt: string; status: string }>;
    conversation: { id: string } | null;
    metrics: { visits: number; appointments: number; cancellations: number; noShows: number };
  } | null>(null);
  const [create, setCreate] = useState(false);

  async function load() {
    setData(await api(`/api/customers/${id}`));
  }
  useEffect(() => {
    void load();
  }, [id]);

  if (!data) return <div className="p-8 text-sm text-[var(--color-muted)]">Loading…</div>;
  const c = data.customer;
  const upcoming = data.appointments.find((a) => a.status === "CONFIRMED" || a.status === "PENDING");

  return (
    <div>
      <PageHeader
        title={customerName(c)}
        subtitle={c.phone}
        actions={
          <div className="flex gap-2">
            {data.conversation ? (
              <Link href={`/inbox?c=${data.conversation.id}`}>
                <Button kind="ghost">Open conversation</Button>
              </Link>
            ) : null}
            <Button kind="gold" onClick={() => setCreate(true)}>
              Create appointment
            </Button>
          </div>
        }
      />
      <div className="mb-6 flex flex-wrap gap-2">
        <Badge>{c.preferredLanguage.toUpperCase()}</Badge>
      </div>
      <div className="mb-6 grid gap-3 sm:grid-cols-4">
        <Surface className="p-4"><div className="text-xs text-[var(--color-muted)]">Visits</div><div className="font-display text-3xl">{data.metrics.visits}</div></Surface>
        <Surface className="p-4"><div className="text-xs text-[var(--color-muted)]">Appointments</div><div className="font-display text-3xl">{data.metrics.appointments}</div></Surface>
        <Surface className="p-4"><div className="text-xs text-[var(--color-muted)]">Cancellations</div><div className="font-display text-3xl">{data.metrics.cancellations}</div></Surface>
        <Surface className="p-4"><div className="text-xs text-[var(--color-muted)]">No-shows</div><div className="font-display text-3xl">{data.metrics.noShows}</div></Surface>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Surface className="p-5">
          <div className="font-display text-2xl">Upcoming</div>
          {upcoming ? <p className="mt-2 text-sm">{fmtTime(upcoming.startsAt)}</p> : <EmptyState title="No upcoming appointment." />}
          <div className="mt-6 font-display text-2xl">History</div>
          <ul className="mt-2 text-sm">
            {data.appointments.map((a) => (
              <li key={a.id} className="flex justify-between border-b border-[var(--color-line)] py-2">
                <span>{fmtTime(a.startsAt)}</span>
                <Badge>{a.status}</Badge>
              </li>
            ))}
          </ul>
        </Surface>
        <Surface className="p-5">
          <div className="font-display text-2xl">Notes</div>
          <Textarea
            defaultValue={c.notes ?? ""}
            onBlur={(e) => void api(`/api/customers/${c.id}`, { method: "PATCH", body: JSON.stringify({ notes: e.target.value }) })}
          />
        </Surface>
      </div>
      <CreateAppointment open={create} onClose={() => setCreate(false)} presetCustomerId={c.id} onCreated={() => void load()} />
    </div>
  );
}
