"use client";

import { useEffect, useState } from "react";
import { api, fmtClock, customerName, shopDateKey, shopWallToIso } from "@/lib/api";
import { Button, Dialog, Field, Input, Select } from "@/ui";

type Customer = { id: string; displayName?: string | null; preferredName?: string | null; phone: string };
type Service = { id: string; nameEn: string; durationMinutes: number | null; bookable: boolean; enabled: boolean; archivedAt?: string | null };
type Barber = { id: string; displayName: string; active: boolean };

export function CreateAppointment({
  open,
  onClose,
  presetCustomerId,
  presetDate,
  presetStartsAt,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  presetCustomerId?: string;
  presetDate?: string;
  presetStartsAt?: string;
  onCreated?: (id: string) => void;
}) {
  const [q, setQ] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState(presetCustomerId ?? "");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [services, setServices] = useState<Service[]>([]);
  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [serviceId, setServiceId] = useState("");
  const [barberId, setBarberId] = useState("");
  const [date, setDate] = useState(() => shopDateKey());
  const [slots, setSlots] = useState<string[]>([]);
  const [startsAt, setStartsAt] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    void api<{ items: Service[] }>("/api/services").then((d) => setServices(d.items.filter((s) => s.enabled && !s.archivedAt)));
    void api<{ items: Barber[] }>("/api/barbers").then((d) => {
      setBarbers(d.items.filter((b) => b.active));
      if (!barberId && d.items[0]) setBarberId(d.items[0].id);
    });
    if (presetCustomerId) setCustomerId(presetCustomerId);
    if (presetDate) setDate(presetDate);
    if (presetStartsAt) {
      setStartsAt(presetStartsAt);
      setDate(shopDateKey(new Date(presetStartsAt)));
    }
  }, [open, presetCustomerId, presetDate, presetStartsAt, barberId]);

  useEffect(() => {
    if (!q.trim()) return;
    const t = setTimeout(() => {
      void api<{ items: Customer[] }>(`/api/customers?q=${encodeURIComponent(q)}`).then((d) => setCustomers(d.items));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!serviceId || !barberId || !date) return;
    const from = shopWallToIso(date, 0);
    const to = shopWallToIso(date, 23 * 60 + 59);
    void api<{ slots: string[] }>(
      `/api/appointments/slots?barberId=${barberId}&serviceId=${serviceId}&from=${from}&to=${to}`,
    )
      .then((d) => setSlots(d.slots ?? []))
      .catch(() => setSlots([]));
  }, [serviceId, barberId, date]);

  async function submit() {
    setBusy(true);
    setError("");
    try {
      let cid = customerId;
      if (!cid) {
        if (!newName || !newPhone) throw new Error("Choose or create a customer");
        const created = await api<{ customer: Customer }>("/api/customers", {
          method: "POST",
          body: JSON.stringify({ displayName: newName, phone: newPhone }),
        });
        cid = created.customer.id;
      }
      if (!serviceId || !barberId || !startsAt) throw new Error("Service, barber, and time are required");
      const res = await api<{ appointment: { id: string } }>("/api/appointments", {
        method: "POST",
        body: JSON.stringify({ customerId: cid, serviceId, barberId, startsAt, notes }),
      });
      onCreated?.(res.appointment.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create appointment");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={onClose} title="New appointment" wide>
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <Field label="Customer">
            <Input placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
          </Field>
          <div className="mb-3 max-h-36 overflow-y-auto rounded-lg border border-[var(--color-line)]">
            {customers.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCustomerId(c.id)}
                className={`block w-full px-3 py-2 text-left text-sm ${customerId === c.id ? "bg-[var(--color-gold-soft)]" : ""}`}
              >
                {customerName(c)} <span className="text-[var(--color-muted)]">{c.phone}</span>
              </button>
            ))}
          </div>
          <p className="mb-2 text-xs text-[var(--color-muted)]">Or create a new customer</p>
          <Field label="Name">
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} />
          </Field>
          <Field label="Phone">
            <Input value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
          </Field>
        </div>
        <div>
          <Field label="Service">
            <Select value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
              <option value="">Select</option>
              {services.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.nameEn}
                  {s.durationMinutes ? ` · ${s.durationMinutes} min` : ""}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Barber">
            <Select value={barberId} onChange={(e) => setBarberId(e.target.value)}>
              {barbers.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.displayName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Available time" hint="Times come from the live schedule. Overlaps are blocked.">
            <div className="flex flex-wrap gap-2">
              {slots.length === 0 ? <span className="text-sm text-[var(--color-muted)]">No open times for this day.</span> : null}
              {slots.map((iso) => (
                <button
                  key={iso}
                  type="button"
                  onClick={() => setStartsAt(iso)}
                  className={`rounded-lg border px-3 py-1.5 text-sm ${startsAt === iso ? "border-[var(--color-gold)] bg-[var(--color-gold-soft)]" : "border-[var(--color-line-strong)]"}`}
                >
                  {fmtClock(iso)}
                </button>
              ))}
            </div>
          </Field>
          <Field label="Notes">
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
        </div>
      </div>
      {error ? <p className="mb-3 text-sm text-[var(--color-danger)]">{error}</p> : null}
      <div className="flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => void submit()} disabled={busy}>
          {busy ? "Saving…" : "Create appointment"}
        </Button>
      </div>
    </Dialog>
  );
}
