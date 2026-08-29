"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Button, Dialog, Field, Input, PageHeader, Surface, Switch } from "@/ui";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type Barber = {
  id: string;
  name: string;
  displayName: string;
  photoUrl: string | null;
  active: boolean;
  hours: Array<{ weekday: number; closed: boolean; opensAt: string | null; closesAt: string | null }>;
  breaks: Array<{ weekday: number | null; startsAt: string; endsAt: string; label: string | null }>;
  serviceIds: string[];
};
type Service = { id: string; nameEn: string };

export default function TeamPage() {
  const [items, setItems] = useState<Barber[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [edit, setEdit] = useState<Barber | null>(null);
  const [create, setCreate] = useState(false);
  const [name, setName] = useState("");

  async function load() {
    const b = await api<{ items: Barber[] }>("/api/barbers");
    setItems(b.items);
    const s = await api<{ items: Service[] }>("/api/services");
    setServices(s.items);
  }
  useEffect(() => {
    void load();
  }, []);

  async function saveHours(b: Barber) {
    await api(`/api/barbers/${b.id}/hours`, { method: "PUT", body: JSON.stringify({ hours: b.hours }) });
    await api(`/api/barbers/${b.id}/breaks`, { method: "PUT", body: JSON.stringify({ breaks: b.breaks }) });
    await api(`/api/barbers/${b.id}`, { method: "PATCH", body: JSON.stringify({ serviceIds: b.serviceIds, displayName: b.displayName, name: b.name, active: b.active, photoUrl: b.photoUrl }) });
    setEdit(null);
    await load();
  }

  return (
    <div>
      <PageHeader title="Team" actions={<Button kind="gold" onClick={() => setCreate(true)}>Add barber</Button>} />
      <div className="space-y-3">
        {items.map((b) => (
          <Surface key={b.id} className="flex items-center justify-between p-4">
            <div>
              <div className="font-medium">{b.displayName}</div>
              <div className="text-sm text-[var(--color-muted)]">{b.active ? "Active" : "Inactive"} · {b.serviceIds.length} services</div>
            </div>
            <Button size="sm" kind="ghost" onClick={() => setEdit(JSON.parse(JSON.stringify(b)))}>Edit</Button>
          </Surface>
        ))}
      </div>
      <Dialog open={create} onClose={() => setCreate(false)} title="Add barber">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Button onClick={() => void api("/api/barbers", { method: "POST", body: JSON.stringify({ name, displayName: name }) }).then(() => { setCreate(false); setName(""); void load(); })}>Save</Button>
      </Dialog>
      <Dialog open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.displayName ?? "Barber"} wide>
        {edit ? (
          <div>
            <Field label="Display name"><Input value={edit.displayName} onChange={(e) => setEdit({ ...edit, displayName: e.target.value })} /></Field>
            <Field label="Photo URL"><Input value={edit.photoUrl ?? ""} onChange={(e) => setEdit({ ...edit, photoUrl: e.target.value || null })} /></Field>
            <Switch checked={edit.active} onChange={(v) => setEdit({ ...edit, active: v })} label="Active" />
            <div className="mb-4 text-sm">
              <div className="mb-2 text-xs uppercase text-[var(--color-muted)]">Services</div>
              {services.map((s) => (
                <label key={s.id} className="mr-3 inline-flex items-center gap-1 text-sm">
                  <input
                    type="checkbox"
                    checked={edit.serviceIds.includes(s.id)}
                    onChange={(e) => setEdit({ ...edit, serviceIds: e.target.checked ? [...edit.serviceIds, s.id] : edit.serviceIds.filter((id) => id !== s.id) })}
                  />
                  {s.nameEn}
                </label>
              ))}
            </div>
            {DAYS.map((label, i) => {
              const weekday = i + 1;
              const h = edit.hours.find((x) => x.weekday === weekday) ?? { weekday, closed: weekday === 7, opensAt: "10:00", closesAt: "19:00" };
              const br = edit.breaks.find((x) => x.weekday === weekday);
              return (
                <div key={weekday} className="mb-2 grid grid-cols-2 gap-2 md:grid-cols-5 md:items-center">
                  <div className="text-sm">{label}</div>
                  <label className="text-xs"><input type="checkbox" checked={!h.closed} onChange={(e) => {
                    const hours = edit.hours.filter((x) => x.weekday !== weekday);
                    hours.push({ ...h, closed: !e.target.checked, opensAt: h.opensAt ?? "10:00", closesAt: h.closesAt ?? "19:00" });
                    setEdit({ ...edit, hours });
                  }} /> Open</label>
                  <Input value={h.opensAt ?? "10:00"} onChange={(e) => {
                    const hours = edit.hours.filter((x) => x.weekday !== weekday);
                    hours.push({ ...h, opensAt: e.target.value });
                    setEdit({ ...edit, hours });
                  }} />
                  <Input value={h.closesAt ?? "19:00"} onChange={(e) => {
                    const hours = edit.hours.filter((x) => x.weekday !== weekday);
                    hours.push({ ...h, closesAt: e.target.value });
                    setEdit({ ...edit, hours });
                  }} />
                  <Input placeholder="Break 13:00–14:00" defaultValue={br ? `${br.startsAt.slice(0,5)}–${br.endsAt.slice(0,5)}` : ""} onBlur={(e) => {
                    const m = e.target.value.match(/(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/);
                    const breaks = edit.breaks.filter((x) => x.weekday !== weekday);
                    if (m) breaks.push({ weekday, startsAt: m[1], endsAt: m[2], label: "Break" });
                    setEdit({ ...edit, breaks });
                  }} />
                </div>
              );
            })}
            <div className="mt-4 flex justify-end gap-2">
              <Button kind="ghost" onClick={() => setEdit(null)}>Cancel</Button>
              <Button onClick={() => void saveHours(edit)}>Save</Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
