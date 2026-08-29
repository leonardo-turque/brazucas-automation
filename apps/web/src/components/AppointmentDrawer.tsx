"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { api, customerName, fmtClock, fmtTime, shopDateKey, shopWallToIso } from "@/lib/api";
import { Badge, Button, Confirm, Field, Input } from "@/ui";

type Detail = {
  appointment: {
    id: string;
    startsAt: string;
    endsAt: string;
    status: string;
    source: string;
    notes: string | null;
    createdAt: string;
    conversationId: string | null;
    customer: { id: string; displayName?: string | null; phone: string };
    service: { id: string; nameEn: string };
    barber: { id: string; displayName: string };
  };
  activity: Array<{ action: string; createdAt: string }>;
};

export function AppointmentDrawer({
  id,
  onClose,
  onChanged,
}: {
  id: string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [date, setDate] = useState("");
  const [slots, setSlots] = useState<string[]>([]);
  const [cancel, setCancel] = useState(false);

  async function load() {
    if (!id) return;
    const d = await api<Detail>(`/api/appointments/${id}`);
    setData(d);
    setDate(shopDateKey(new Date(d.appointment.startsAt)));
  }

  useEffect(() => {
    if (!id) {
      setData(null);
      return;
    }
    void load().catch((e) => setError(e instanceof Error ? e.message : "Could not load"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (!data || !date) return;
    void api<{ slots: string[] }>(
      `/api/appointments/slots?barberId=${data.appointment.barber.id}&serviceId=${data.appointment.service.id}&from=${shopWallToIso(date, 0)}&to=${shopWallToIso(date, 23 * 60 + 59)}`,
    )
      .then((d) => setSlots(d.slots ?? []))
      .catch(() => setSlots([]));
  }, [data, date]);

  if (!id) return null;

  const a = data?.appointment;

  async function act(path: string, body: unknown) {
    setError("");
    try {
      await api(path, { method: "POST", body: JSON.stringify(body) });
      onChanged();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update");
    }
  }

  return (
    <div className="fixed inset-y-0 right-0 z-40 w-full max-w-md overflow-y-auto border-l border-[var(--color-line)] bg-[var(--color-surface)] p-6 shadow-soft">
      <button className="mb-4 text-sm text-[var(--color-muted)]" onClick={onClose}>
        Close
      </button>
      {!a ? (
        <p className="text-sm text-[var(--color-muted)]">{error || "Loading…"}</p>
      ) : (
        <>
          <div className="font-display text-3xl">{customerName(a.customer)}</div>
          <p className="text-sm text-[var(--color-muted)]">{a.customer.phone}</p>
          <div className="mt-3 flex gap-2">
            <Badge tone={a.status === "CANCELLED" ? "danger" : a.status === "COMPLETED" ? "ok" : "neutral"}>{a.status}</Badge>
            <Badge>{a.source === "WHATSAPP" ? "WhatsApp AI" : a.source === "DASHBOARD" ? "Dashboard" : "Manual"}</Badge>
          </div>
          <dl className="mt-5 space-y-2 text-sm">
            <div>
              Service <span className="text-[var(--color-muted)]">{a.service.nameEn}</span>
            </div>
            <div>
              Barber <span className="text-[var(--color-muted)]">{a.barber.displayName}</span>
            </div>
            <div>
              Time <span className="text-[var(--color-muted)]">{fmtTime(a.startsAt)} – {fmtClock(a.endsAt)}</span>
            </div>
            {a.notes ? <div>Notes <span className="text-[var(--color-muted)]">{a.notes}</span></div> : null}
            <div>
              Created <span className="text-[var(--color-muted)]">{fmtTime(a.createdAt)}</span>
            </div>
          </dl>
          {error ? <p className="mt-3 text-sm text-[var(--color-danger)]">{error}</p> : null}
          <div className="mt-5 space-y-2">
            <Link href={`/customers/${a.customer.id}`} className="block">
              <Button size="sm" kind="ghost" className="w-full">Open customer</Button>
            </Link>
            {a.conversationId ? (
              <Link href={`/inbox?c=${a.conversationId}`} className="block">
                <Button size="sm" kind="ghost" className="w-full">Open conversation</Button>
              </Link>
            ) : null}
            <Button size="sm" className="w-full" onClick={() => void act(`/api/appointments/${a.id}/status`, { status: "COMPLETED" })}>
              Mark completed
            </Button>
            <Button size="sm" kind="ghost" className="w-full" onClick={() => void act(`/api/appointments/${a.id}/status`, { status: "NO_SHOW" })}>
              Mark no-show
            </Button>
            <Button size="sm" kind="danger" className="w-full" onClick={() => setCancel(true)}>
              Cancel
            </Button>
          </div>
          <div className="mt-8">
            <div className="mb-2 font-display text-xl">Reschedule</div>
            <p className="mb-3 text-xs text-[var(--color-muted)]">Times come from the live schedule. Overlaps are rejected by the server.</p>
            <Field label="Date">
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-2">
              {slots.length === 0 ? <span className="text-sm text-[var(--color-muted)]">No open times this day.</span> : null}
              {slots.map((iso) => (
                <button
                  key={iso}
                  type="button"
                  className="rounded-lg border border-[var(--color-line-strong)] px-3 py-1.5 text-sm hover:border-[var(--color-gold)]"
                  onClick={() => void act(`/api/appointments/${a.id}/reschedule`, { startsAt: iso })}
                >
                  {fmtClock(iso)}
                </button>
              ))}
            </div>
          </div>
          {data.activity.length ? (
            <div className="mt-8">
              <div className="text-xs uppercase tracking-wide text-[var(--color-muted)]">Activity</div>
              <ul className="mt-2 space-y-1 text-sm">
                {data.activity.map((ev, i) => (
                  <li key={i}>
                    {ev.action.replace("appointment.", "").replace(".", " ")} · {fmtTime(ev.createdAt)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
      <Confirm
        open={cancel}
        title="Cancel appointment?"
        body="The time will be freed. The customer is not messaged automatically."
        confirmLabel="Cancel appointment"
        danger
        onClose={() => setCancel(false)}
        onConfirm={() => {
          if (!a) return;
          setCancel(false);
          void act(`/api/appointments/${a.id}/cancel`, {});
        }}
      />
    </div>
  );
}
