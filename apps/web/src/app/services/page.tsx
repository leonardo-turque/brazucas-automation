"use client";

import { useEffect, useState } from "react";
import { api, money } from "@/lib/api";
import { Badge, Button, Confirm, Dialog, EmptyState, Field, Input, PageHeader, Select, Surface, Switch, Textarea } from "@/ui";

type Service = {
  id: string;
  nameEn: string;
  namePt: string;
  descriptionEn: string | null;
  descriptionPt: string | null;
  durationMinutes: number | null;
  bufferMinutes: number;
  bufferBeforeMinutes: number;
  priceCents: number | null;
  enabled: boolean;
  bookable: boolean;
  archivedAt: string | null;
};

const blank: Partial<Service> = {
  nameEn: "",
  namePt: "",
  descriptionEn: "",
  descriptionPt: "",
  durationMinutes: 45,
  bufferMinutes: 0,
  bufferBeforeMinutes: 0,
  priceCents: null,
  enabled: true,
  bookable: false,
};

export default function ServicesPage() {
  const [items, setItems] = useState<Service[]>([]);
  const [edit, setEdit] = useState<Partial<Service> | null>(null);
  const [archiveId, setArchiveId] = useState<string | null>(null);
  const [barbers, setBarbers] = useState<Array<{ id: string; displayName: string; serviceIds: string[] }>>([]);
  const [barberIds, setBarberIds] = useState<string[]>([]);

  async function load() {
    const s = await api<{ items: Service[] }>("/api/services");
    setItems(s.items.filter((x) => !x.archivedAt));
    const b = await api<{ items: Array<{ id: string; displayName: string; serviceIds: string[] }> }>("/api/barbers");
    setBarbers(b.items);
  }
  useEffect(() => {
    void load();
  }, []);

  async function save() {
    if (!edit) return;
    const payload = {
      slug: (edit.nameEn || "service").toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      nameEn: edit.nameEn,
      namePt: edit.namePt || edit.nameEn,
      descriptionEn: edit.descriptionEn,
      descriptionPt: edit.descriptionPt,
      durationMinutes: edit.durationMinutes,
      bufferMinutes: edit.bufferMinutes ?? 0,
      bufferBeforeMinutes: edit.bufferBeforeMinutes ?? 0,
      priceCents: edit.priceCents,
      enabled: edit.enabled,
      bookable: edit.bookable,
      durationStatus: edit.durationMinutes ? "VERIFIED" : "UNCONFIRMED",
      priceStatus: edit.priceCents != null ? "VERIFIED" : "UNCONFIRMED",
    };
    if (edit.id) await api(`/api/services/${edit.id}`, { method: "PATCH", body: JSON.stringify({ ...payload, barberIds }) });
    else await api("/api/services", { method: "POST", body: JSON.stringify({ ...payload, barberIds }) });
    setEdit(null);
    await load();
  }

  return (
    <div>
      <PageHeader title="Services" subtitle="Prices and durations you set here are what the assistant and calendar use." actions={<Button kind="gold" onClick={() => { setBarberIds([]); setEdit({ ...blank }); }}>Create service</Button>} />
      <div className="space-y-3">
        {items.length === 0 ? <EmptyState title="No services yet." action={<Button onClick={() => setEdit({ ...blank })}>Create service</Button>} /> : null}
        {items.map((s) => (
          <Surface key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <div className="font-medium">{s.nameEn}</div>
              <div className="text-sm text-[var(--color-muted)]">
                {s.durationMinutes ? `${s.durationMinutes} min` : "Duration needed"} · {money(s.priceCents)} · {barbers.filter((b) => b.serviceIds.includes(s.id)).length} barbers
              </div>
              <div className="mt-1 flex gap-1">
                <Badge tone={s.bookable ? "ok" : "warn"}>{s.bookable ? "AI booking enabled" : "AI booking off"}</Badge>
                {!s.enabled ? <Badge>Disabled</Badge> : null}
              </div>
            </div>
            <div className="flex gap-2">
              <Button size="sm" kind="ghost" onClick={() => {
                setBarberIds(barbers.filter((b) => b.serviceIds.includes(s.id)).map((b) => b.id));
                setEdit(s);
              }}>Edit</Button>
              <Button size="sm" kind="ghost" onClick={() => void api(`/api/services/${s.id}/duplicate`, { method: "POST" }).then(load)}>Duplicate</Button>
              <Button size="sm" kind="ghost" onClick={() => setArchiveId(s.id)}>Disable</Button>
            </div>
          </Surface>
        ))}
      </div>
      <Dialog open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.id ? "Edit service" : "Create service"} wide>
        {edit ? (
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="English name"><Input value={edit.nameEn ?? ""} onChange={(e) => setEdit({ ...edit, nameEn: e.target.value })} /></Field>
            <Field label="Portuguese name"><Input value={edit.namePt ?? ""} onChange={(e) => setEdit({ ...edit, namePt: e.target.value })} /></Field>
            <Field label="Description EN"><Textarea value={edit.descriptionEn ?? ""} onChange={(e) => setEdit({ ...edit, descriptionEn: e.target.value })} /></Field>
            <Field label="Description PT"><Textarea value={edit.descriptionPt ?? ""} onChange={(e) => setEdit({ ...edit, descriptionPt: e.target.value })} /></Field>
            <Field label="Duration (minutes)"><Input type="number" value={edit.durationMinutes ?? ""} onChange={(e) => setEdit({ ...edit, durationMinutes: Number(e.target.value) || null })} /></Field>
            <Field label="Price (USD)"><Input type="number" step="0.01" value={edit.priceCents != null ? edit.priceCents / 100 : ""} onChange={(e) => setEdit({ ...edit, priceCents: e.target.value === "" ? null : Math.round(Number(e.target.value) * 100) })} /></Field>
            <Field label="Buffer after (min)"><Input type="number" value={edit.bufferMinutes ?? 0} onChange={(e) => setEdit({ ...edit, bufferMinutes: Number(e.target.value) })} /></Field>
            <Field label="Buffer before (min)"><Input type="number" value={edit.bufferBeforeMinutes ?? 0} onChange={(e) => setEdit({ ...edit, bufferBeforeMinutes: Number(e.target.value) })} /></Field>
            <Switch checked={Boolean(edit.enabled)} onChange={(v) => setEdit({ ...edit, enabled: v })} label="Active" />
            <Switch checked={Boolean(edit.bookable)} onChange={(v) => setEdit({ ...edit, bookable: v })} label="Bookable through AI" />
            <div className="md:col-span-2">
              <div className="mb-2 text-xs uppercase tracking-[0.12em] text-[var(--color-muted)]">Barbers eligible</div>
              <div className="flex flex-wrap gap-3">
                {barbers.map((b) => (
                  <label key={b.id} className="inline-flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={barberIds.includes(b.id)}
                      onChange={(e) => setBarberIds(e.target.checked ? [...barberIds, b.id] : barberIds.filter((id) => id !== b.id))}
                    />
                    {b.displayName}
                  </label>
                ))}
              </div>
            </div>
          </div>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button kind="ghost" onClick={() => setEdit(null)}>Cancel</Button>
          <Button onClick={() => void save()}>Save</Button>
        </div>
      </Dialog>
      <Confirm
        open={Boolean(archiveId)}
        title="Disable this service?"
        body="If it has history, it will be archived instead of deleted. The assistant will stop offering it."
        confirmLabel="Disable"
        onClose={() => setArchiveId(null)}
        onConfirm={() => {
          if (archiveId) void api(`/api/services/${archiveId}/archive`, { method: "POST" }).then(() => {
            setArchiveId(null);
            void load();
          });
        }}
      />
      <Select className="hidden" />
    </div>
  );
}
