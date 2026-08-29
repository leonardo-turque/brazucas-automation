"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Button, Field, Input, PageHeader, Select, Surface, Switch, Tabs, Textarea } from "@/ui";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export default function SettingsPage() {
  const [tab, setTab] = useState("business");
  const [biz, setBiz] = useState<Record<string, unknown> | null>(null);
  const [hours, setHours] = useState<Array<{ weekday: number; closed: boolean; opensAt: string | null; closesAt: string | null }>>([]);
  const [auto, setAuto] = useState<Record<string, unknown> | null>(null);
  const [templates, setTemplates] = useState<Array<{ id: string; slug: string; name: string; bodyEn: string; bodyPt: string; enabled: boolean }>>([]);
  const [pw, setPw] = useState({ current: "", next: "" });
  const [msg, setMsg] = useState("");

  async function load() {
    const b = await api<{ business: Record<string, unknown>; hours: typeof hours }>("/api/business");
    setBiz(b.business);
    setHours(b.hours);
    setAuto((await api<{ settings: Record<string, unknown> }>("/api/settings/automation")).settings);
    setTemplates((await api<{ items: typeof templates }>("/api/templates")).items);
  }
  useEffect(() => {
    void load();
  }, []);

  async function saveBiz(patch: Record<string, unknown>) {
    await api("/api/business", { method: "PATCH", body: JSON.stringify(patch) });
    setMsg("Saved");
    await load();
  }

  if (!biz || !auto) return <div>Loading…</div>;

  return (
    <div>
      <PageHeader title="Settings" subtitle="How the shop runs. Nothing technical lives here." />
      {msg ? <p className="mb-3 text-sm text-[var(--color-ok)]">{msg}</p> : null}
      <div className="mb-6">
        <Tabs value={tab} onChange={setTab} items={[
          { id: "business", label: "Business" },
          { id: "booking", label: "Booking" },
          { id: "automation", label: "Automation" },
          { id: "notifications", label: "Notifications" },
          { id: "account", label: "Account" },
        ]} />
      </div>

      {tab === "business" ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Surface className="p-5">
            <Field label="Business name"><Input defaultValue={String(biz.legalName ?? "")} onBlur={(e) => void saveBiz({ legalName: e.target.value, shortName: e.target.value })} /></Field>
            <Field label="Public phone"><Input defaultValue={String(biz.phoneDisplay ?? "")} onBlur={(e) => void saveBiz({ phoneDisplay: e.target.value })} /></Field>
            <Field label="WhatsApp number"><Input defaultValue={String(biz.whatsappE164 ?? "")} onBlur={(e) => void saveBiz({ whatsappE164: e.target.value })} /></Field>
            <Field label="Address"><Input defaultValue={String(biz.addressStreet ?? "")} onBlur={(e) => void saveBiz({ addressStreet: e.target.value })} /></Field>
            <Field label="Google Maps URL"><Input defaultValue={String(biz.googleMapsUrl ?? "")} onBlur={(e) => void saveBiz({ googleMapsUrl: e.target.value })} /></Field>
            <Field label="Instagram"><Input defaultValue={String(biz.instagram ?? "")} onBlur={(e) => void saveBiz({ instagram: e.target.value })} /></Field>
            <Field label="Facebook"><Input defaultValue={String(biz.facebook ?? "")} onBlur={(e) => void saveBiz({ facebook: e.target.value })} /></Field>
            <Field label="Website"><Input defaultValue={String(biz.website ?? "")} onBlur={(e) => void saveBiz({ website: e.target.value })} /></Field>
          </Surface>
          <Surface className="p-5">
            <div className="mb-3 font-display text-2xl">Hours</div>
            {DAYS.map((label, i) => {
              const weekday = i + 1;
              const h = hours.find((x) => x.weekday === weekday) ?? { weekday, closed: weekday === 7, opensAt: "10:00", closesAt: "19:00" };
              return (
                <div key={weekday} className="mb-2 grid grid-cols-[1fr_auto_auto] items-center gap-2">
                  <label className="text-sm">
                    <input type="checkbox" className="mr-2" defaultChecked={!h.closed} onChange={(e) => {
                      const next = hours.filter((x) => x.weekday !== weekday);
                      next.push({ weekday, closed: !e.target.checked, opensAt: h.opensAt ?? "10:00", closesAt: h.closesAt ?? "19:00" });
                      setHours(next);
                    }} />
                    {label}
                  </label>
                  <Input className="w-28" defaultValue={(h.opensAt ?? "10:00").slice(0, 5)} onBlur={(e) => {
                    const next = hours.filter((x) => x.weekday !== weekday);
                    next.push({ ...h, weekday, opensAt: e.target.value });
                    setHours(next);
                  }} />
                  <Input className="w-28" defaultValue={(h.closesAt ?? "19:00").slice(0, 5)} onBlur={(e) => {
                    const next = hours.filter((x) => x.weekday !== weekday);
                    next.push({ ...h, weekday, closesAt: e.target.value });
                    setHours(next);
                  }} />
                </div>
              );
            })}
            <Button className="mt-3" onClick={() => void api("/api/business/hours", { method: "PUT", body: JSON.stringify({ hours }) }).then(() => setMsg("Hours saved"))}>Save hours</Button>
            <div className="mt-8">
              <div className="mb-2 font-display text-xl">Special days</div>
              <p className="mb-3 text-xs text-[var(--color-muted)]">Holidays and temporary closures. The assistant respects these immediately.</p>
              <SpecialDays />
            </div>
          </Surface>
        </div>
      ) : null}

      {tab === "booking" ? (
        <Surface className="max-w-xl p-5">
          <Field label="Minimum advance (minutes)"><Input type="number" defaultValue={Number(biz.minNoticeMinutes)} onBlur={(e) => void saveBiz({ minNoticeMinutes: Number(e.target.value) })} /></Field>
          <Field label="Maximum future booking (days)"><Input type="number" defaultValue={Number(biz.maxAdvanceDays)} onBlur={(e) => void saveBiz({ maxAdvanceDays: Number(e.target.value) })} /></Field>
          <Field label="Default buffer (minutes)"><Input type="number" defaultValue={Number(biz.bookingBufferMinutes)} onBlur={(e) => void saveBiz({ bookingBufferMinutes: Number(e.target.value) })} /></Field>
          <Field label="Cancellation cutoff (minutes)"><Input type="number" defaultValue={Number(biz.cancellationCutoffMinutes ?? 120)} onBlur={(e) => void saveBiz({ cancellationCutoffMinutes: Number(e.target.value) })} /></Field>
          <Switch checked={Boolean(biz.allowSameDayBooking)} onChange={(v) => void saveBiz({ allowSameDayBooking: v })} label="Allow same-day booking" />
          <Switch checked={Boolean(biz.allowReschedule)} onChange={(v) => void saveBiz({ allowReschedule: v })} label="Allow rescheduling" />
          <Switch checked={Boolean(biz.allowCancel)} onChange={(v) => void saveBiz({ allowCancel: v })} label="Allow cancellations" />
          <Switch checked={Boolean(biz.allowRescheduleWhatsapp)} onChange={(v) => void saveBiz({ allowRescheduleWhatsapp: v })} label="Allow rescheduling from WhatsApp" />
          <Switch checked={Boolean(biz.allowCancelWhatsapp)} onChange={(v) => void saveBiz({ allowCancelWhatsapp: v })} label="Allow cancellations from WhatsApp" />
        </Surface>
      ) : null}

      {tab === "automation" ? (
        <Surface className="max-w-xl p-5">
          <Switch checked={Boolean(auto.enabled)} onChange={(v) => void api("/api/settings/automation", { method: "PATCH", body: JSON.stringify({ enabled: v }) }).then(load)} label="AI receptionist" />
          <Switch checked={Boolean(auto.repliesEnabled)} onChange={(v) => void api("/api/settings/automation", { method: "PATCH", body: JSON.stringify({ repliesEnabled: v }) }).then(load)} label="Automatic replies" />
          <Switch checked={Boolean(auto.autoBookingEnabled)} onChange={(v) => void api("/api/settings/automation", { method: "PATCH", body: JSON.stringify({ autoBookingEnabled: v }) }).then(load)} label="Automatic booking" />
          <Switch checked={Boolean(auto.autoRescheduleEnabled)} onChange={(v) => void api("/api/settings/automation", { method: "PATCH", body: JSON.stringify({ autoRescheduleEnabled: v }) }).then(load)} label="Automatic rescheduling" />
          <Switch checked={Boolean(auto.autoCancelEnabled)} onChange={(v) => void api("/api/settings/automation", { method: "PATCH", body: JSON.stringify({ autoCancelEnabled: v }) }).then(load)} label="Automatic cancellations" />
          <Switch checked={Boolean(auto.escalateComplaints)} onChange={(v) => void api("/api/settings/automation", { method: "PATCH", body: JSON.stringify({ escalateComplaints: v }) }).then(load)} label="Escalate complaints" />
          <Switch checked={Boolean(auto.escalateUnknown)} onChange={(v) => void api("/api/settings/automation", { method: "PATCH", body: JSON.stringify({ escalateUnknown: v }) }).then(load)} label="Escalate unknown questions" />
          <Field label="Tone">
            <Select defaultValue={String(auto.tonePreset ?? "friendly")} onChange={(e) => void api("/api/settings/automation", { method: "PATCH", body: JSON.stringify({ tonePreset: e.target.value }) })}>
              <option value="professional">Professional</option>
              <option value="friendly">Friendly</option>
              <option value="casual">Casual</option>
            </Select>
          </Field>
          <Field label="Custom instructions" hint="How you want the shop to sound. Never used to override safety.">
            <Textarea defaultValue={String(auto.customInstructions ?? "")} onBlur={(e) => void api("/api/settings/automation", { method: "PATCH", body: JSON.stringify({ customInstructions: e.target.value }) })} />
          </Field>
        </Surface>
      ) : null}

      {tab === "notifications" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Surface className="p-5">
            <Switch checked={Boolean(biz.reminder24hEnabled)} onChange={(v) => void saveBiz({ reminder24hEnabled: v })} label="Reminder 24 hours before" />
            <Switch checked={Boolean(biz.reminder2hEnabled)} onChange={(v) => void saveBiz({ reminder2hEnabled: v })} label="Second reminder 2 hours before" />
            <Switch checked={Boolean(biz.followupEnabled)} onChange={(v) => void saveBiz({ followupEnabled: v })} label="Thank-you / follow-up after completed visits" />
            <Field label="Google review URL"><Input defaultValue={String(biz.googleReviewUrl ?? "")} onBlur={(e) => void saveBiz({ googleReviewUrl: e.target.value })} /></Field>
          </Surface>
          <Surface className="p-5">
            {templates.map((t) => (
              <div key={t.id} className="mb-4 border-b border-[var(--color-line)] pb-4">
                <div className="mb-2 font-medium">{t.name}</div>
                <Field label="English"><Textarea defaultValue={t.bodyEn} onBlur={(e) => void api(`/api/templates/${t.id}`, { method: "PATCH", body: JSON.stringify({ bodyEn: e.target.value }) })} /></Field>
                <Field label="Portuguese"><Textarea defaultValue={t.bodyPt} onBlur={(e) => void api(`/api/templates/${t.id}`, { method: "PATCH", body: JSON.stringify({ bodyPt: e.target.value }) })} /></Field>
              </div>
            ))}
          </Surface>
        </div>
      ) : null}

      {tab === "account" ? (
        <Surface className="max-w-md p-5">
          <Field label="Current password"><Input type="password" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} /></Field>
          <Field label="New password"><Input type="password" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} /></Field>
          <Button onClick={() => void api("/api/account/password", { method: "PATCH", body: JSON.stringify(pw) }).then(() => setMsg("Password updated"))}>Update password</Button>
        </Surface>
      ) : null}
    </div>
  );
}

function SpecialDays() {
  const [items, setItems] = useState<Array<{ id: string; date: string; closed: boolean; note: string | null }>>([]);
  const [date, setDate] = useState("");
  const [note, setNote] = useState("Holiday");
  const [closed, setClosed] = useState(true);

  async function load() {
    const b = await api<{ specialHours: typeof items }>("/api/business");
    setItems(b.specialHours ?? []);
  }
  useEffect(() => {
    void load();
  }, []);

  return (
    <div>
      <Field label="Date">
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label="Note">
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <Switch checked={closed} onChange={setClosed} label="Shop closed this day" />
      <Button
        size="sm"
        className="mt-2"
        onClick={() => {
          if (!date) return;
          void api("/api/business/special-hours", {
            method: "POST",
            body: JSON.stringify({ date, closed, note, opensAt: null, closesAt: null }),
          }).then(() => {
            setDate("");
            void load();
          });
        }}
      >
        Save special day
      </Button>
      <ul className="mt-3 text-sm">
        {items.map((s) => (
          <li key={s.id} className="flex justify-between py-1">
            <span>{s.date} · {s.closed ? "Closed" : "Custom hours"} · {s.note}</span>
            <button className="underline" onClick={() => void api(`/api/business/special-hours/${s.id}`, { method: "DELETE" }).then(load)}>
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
