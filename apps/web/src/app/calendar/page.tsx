"use client";

import { useEffect, useMemo, useState } from "react";
import {
  addDateKey,
  api,
  customerName,
  fmtClock,
  mondayOf,
  shopDateKey,
  shopMinutes,
  shopWallToIso,
} from "@/lib/api";
import { Badge, Button, PageHeader, Select, Surface, Tabs, Toast } from "@/ui";
import { CreateAppointment } from "@/components/CreateAppointment";
import { AppointmentDrawer } from "@/components/AppointmentDrawer";

type Row = {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  customer: { displayName?: string | null; phone: string };
  service: { nameEn: string };
  barber: { id: string; displayName: string };
};
type Barber = { id: string; displayName: string };
type Blocked = { id: string; startsAt: string; endsAt: string; reason?: string | null; barberId?: string | null };

const START_HOUR = 9;
const END_HOUR = 20;
const PX = 56;
const HOURS = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);

function snapMinutes(total: number) {
  const clamped = Math.max(START_HOUR * 60, Math.min(END_HOUR * 60 - 15, total));
  return Math.round(clamped / 15) * 15;
}

export default function CalendarPage() {
  const [view, setView] = useState<"day" | "week" | "month">("week");
  const [anchorKey, setAnchorKey] = useState(() => shopDateKey());
  const [items, setItems] = useState<Row[]>([]);
  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [barberId, setBarberId] = useState("");
  const [blocked, setBlocked] = useState<Blocked[]>([]);
  const [create, setCreate] = useState(false);
  const [presetDate, setPresetDate] = useState<string | undefined>();
  const [presetStartsAt, setPresetStartsAt] = useState<string | undefined>();
  const [block, setBlock] = useState(false);
  const [blockFrom, setBlockFrom] = useState("");
  const [blockTo, setBlockTo] = useState("");
  const [blockReason, setBlockReason] = useState("Personal");
  const [openId, setOpenId] = useState<string | null>(null);
  const [toast, setToast] = useState("");

  const weekStart = mondayOf(anchorKey);
  const dayKeys = useMemo(() => {
    if (view === "day") return [anchorKey];
    if (view === "month") {
      const [y, m] = anchorKey.split("-").map(Number);
      const first = `${y}-${String(m).padStart(2, "0")}-01`;
      const start = mondayOf(first);
      return Array.from({ length: 42 }, (_, i) => addDateKey(start, i));
    }
    return Array.from({ length: 7 }, (_, i) => addDateKey(weekStart, i));
  }, [view, anchorKey, weekStart]);

  const range = useMemo(() => {
    const from = shopWallToIso(dayKeys[0]!, START_HOUR * 60);
    const last = dayKeys[dayKeys.length - 1]!;
    const to = shopWallToIso(last, END_HOUR * 60);
    return { from, to };
  }, [dayKeys]);

  async function load() {
    const data = await api<{ items: Row[] }>(`/api/appointments?from=${range.from}&to=${range.to}`);
    setItems(barberId ? data.items.filter((i) => i.barber.id === barberId) : data.items);
    const biz = await api<{ blockedTimes: Blocked[] }>("/api/business");
    setBlocked(biz.blockedTimes ?? []);
  }

  useEffect(() => {
    void api<{ items: Barber[] }>("/api/barbers").then((d) => setBarbers(d.items));
  }, []);
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.from, range.to, barberId]);

  function shift(dir: number) {
    if (view === "month") {
      const [y, m] = anchorKey.split("-").map(Number);
      const next = new Date(Date.UTC(y, m - 1 + dir, 1));
      setAnchorKey(`${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-01`);
      return;
    }
    setAnchorKey(addDateKey(anchorKey, dir * (view === "week" ? 7 : 1)));
  }

  async function dropOn(dateKey: string, clientY: number, columnTop: number, apptId: string) {
    const y = clientY - columnTop;
    const minutes = snapMinutes(START_HOUR * 60 + (y / PX) * 60);
    const iso = shopWallToIso(dateKey, minutes);
    try {
      await api(`/api/appointments/${apptId}/reschedule`, { method: "POST", body: JSON.stringify({ startsAt: iso }) });
      await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : "That time is not available");
      await load();
    }
  }

  const resourceCols: Array<{ key: string; label: string; barberId?: string; dateKey: string }> =
    view === "day"
      ? (barberId ? barbers.filter((b) => b.id === barberId) : barbers).map((b) => ({
          key: b.id,
          label: b.displayName,
          barberId: b.id,
          dateKey: anchorKey,
        }))
      : dayKeys.slice(0, 7).map((key) => ({
          key,
          label: new Date(shopWallToIso(key, 12 * 60)).toLocaleDateString("en-US", {
            timeZone: "America/Los_Angeles",
            weekday: "short",
            month: "short",
            day: "numeric",
          }),
          dateKey: key,
        }));

  const monthLabel = new Date(shopWallToIso(anchorKey, 12 * 60)).toLocaleDateString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "long",
    year: "numeric",
  });

  return (
    <div>
      <PageHeader
        title="Calendar"
        subtitle={view === "month" ? monthLabel : undefined}
        actions={
          <div className="flex gap-2">
            <Button kind="ghost" onClick={() => setBlock(true)}>Block time</Button>
            <Button kind="gold" onClick={() => { setPresetDate(anchorKey); setPresetStartsAt(undefined); setCreate(true); }}>
              New appointment
            </Button>
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Tabs value={view} onChange={(v) => setView(v as typeof view)} items={[{ id: "day", label: "Day" }, { id: "week", label: "Week" }, { id: "month", label: "Month" }]} />
        <Button kind="ghost" size="sm" onClick={() => shift(-1)}>Prev</Button>
        <Button kind="ghost" size="sm" onClick={() => setAnchorKey(shopDateKey())}>Today</Button>
        <Button kind="ghost" size="sm" onClick={() => shift(1)}>Next</Button>
        <Select value={barberId} onChange={(e) => setBarberId(e.target.value)} className="w-44">
          <option value="">All barbers</option>
          {barbers.map((b) => (
            <option key={b.id} value={b.id}>{b.displayName}</option>
          ))}
        </Select>
      </div>

      {view === "month" ? (
        <Surface className="overflow-hidden p-3">
          <div className="grid grid-cols-7 gap-px bg-[var(--color-line)]">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d} className="bg-[var(--color-surface)] px-2 py-1 text-xs text-[var(--color-muted)]">{d}</div>
            ))}
            {dayKeys.map((key) => {
              const inMonth = key.slice(0, 7) === anchorKey.slice(0, 7);
              const list = items.filter((i) => shopDateKey(new Date(i.startsAt)) === key);
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => { setAnchorKey(key); setView("day"); }}
                  className={`min-h-24 bg-[var(--color-surface)] p-2 text-left ${inMonth ? "" : "opacity-40"}`}
                >
                  <div className={`text-xs ${key === shopDateKey() ? "font-semibold text-[var(--color-gold)]" : "text-[var(--color-muted)]"}`}>
                    {key.slice(8)}
                  </div>
                  {list.slice(0, 3).map((a) => (
                    <div key={a.id} className="truncate text-[11px]">{fmtClock(a.startsAt)} {customerName(a.customer)}</div>
                  ))}
                  {list.length > 3 ? <div className="text-[10px] text-[var(--color-muted)]">+{list.length - 3}</div> : null}
                </button>
              );
            })}
          </div>
        </Surface>
      ) : (
        <Surface className="overflow-x-auto p-3">
          <div className="flex min-w-[720px]">
            <div className="w-14 shrink-0 pt-10">
              {HOURS.map((h) => (
                <div key={h} className="text-[10px] text-[var(--color-muted)]" style={{ height: PX }}>
                  {h === 12 ? "12 PM" : h > 12 ? `${h - 12} PM` : `${h} AM`}
                </div>
              ))}
            </div>
            <div className="grid min-w-0 flex-1" style={{ gridTemplateColumns: `repeat(${Math.max(resourceCols.length, 1)}, minmax(120px, 1fr))` }}>
              {resourceCols.map((col) => {
                const list = items.filter((i) => {
                  if (shopDateKey(new Date(i.startsAt)) !== col.dateKey) return false;
                  if (col.barberId && i.barber.id !== col.barberId) return false;
                  return true;
                });
                const blocks = blocked.filter((b) => {
                  if (shopDateKey(new Date(b.startsAt)) !== col.dateKey) return false;
                  if (col.barberId && b.barberId && b.barberId !== col.barberId) return false;
                  if (barberId && b.barberId && b.barberId !== barberId) return false;
                  return true;
                });
                return (
                  <div key={col.key} className="border-l border-[var(--color-line)]">
                    <div className="flex h-10 items-center px-2 text-xs text-[var(--color-muted)]">{col.label}</div>
                    <div
                      className="relative bg-[var(--color-canvas)]"
                      style={{ height: HOURS.length * PX }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const id = e.dataTransfer.getData("text/plain");
                        const top = e.currentTarget.getBoundingClientRect().top;
                        if (id) void dropOn(col.dateKey, e.clientY, top, id);
                      }}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest("[data-appt]")) return;
                        const top = e.currentTarget.getBoundingClientRect().top;
                        const minutes = snapMinutes(START_HOUR * 60 + ((e.clientY - top) / PX) * 60);
                        setPresetDate(col.dateKey);
                        setPresetStartsAt(shopWallToIso(col.dateKey, minutes));
                        setCreate(true);
                      }}
                    >
                      {HOURS.map((h) => (
                        <div key={h} className="border-t border-[var(--color-line)]" style={{ height: PX }} />
                      ))}
                      {blocks.map((b) => {
                        const top = ((shopMinutes(b.startsAt) - START_HOUR * 60) / 60) * PX;
                        const height = Math.max(16, ((shopMinutes(b.endsAt) - shopMinutes(b.startsAt)) / 60) * PX);
                        return (
                          <div
                            key={b.id}
                            className="pointer-events-none absolute inset-x-1 rounded bg-[rgba(28,25,21,0.08)] text-[10px] text-[var(--color-muted)]"
                            style={{ top, height }}
                          >
                            <div className="p-1">{b.reason || "Blocked"}</div>
                          </div>
                        );
                      })}
                      {list.map((a) => {
                        const top = ((shopMinutes(a.startsAt) - START_HOUR * 60) / 60) * PX;
                        const height = Math.max(28, ((shopMinutes(a.endsAt) - shopMinutes(a.startsAt)) / 60) * PX);
                        return (
                          <div
                            key={a.id}
                            data-appt
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData("text/plain", a.id);
                              e.dataTransfer.effectAllowed = "move";
                            }}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenId(a.id);
                            }}
                            className="absolute inset-x-1 cursor-grab overflow-hidden rounded-lg bg-[var(--color-surface-2)] p-1.5 text-xs shadow-soft"
                            style={{ top, height }}
                          >
                            <div className="font-medium leading-tight">{fmtClock(a.startsAt)} · {customerName(a.customer)}</div>
                            <div className="truncate text-[var(--color-muted)]">{a.service.nameEn}</div>
                            {view === "week" ? <div className="truncate text-[10px] text-[var(--color-muted)]">{a.barber.displayName}</div> : null}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </Surface>
      )}

      {block ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl bg-[var(--color-surface)] p-5">
            <h2 className="font-display text-2xl">Block time</h2>
            <p className="mb-4 text-sm text-[var(--color-muted)]">The assistant will stop offering this window immediately.</p>
            <label className="mb-2 block text-xs uppercase text-[var(--color-muted)]">From</label>
            <input className="mb-3 h-10 w-full rounded-lg border px-3" type="datetime-local" value={blockFrom} onChange={(e) => setBlockFrom(e.target.value)} />
            <label className="mb-2 block text-xs uppercase text-[var(--color-muted)]">To</label>
            <input className="mb-3 h-10 w-full rounded-lg border px-3" type="datetime-local" value={blockTo} onChange={(e) => setBlockTo(e.target.value)} />
            <label className="mb-2 block text-xs uppercase text-[var(--color-muted)]">Reason</label>
            <input className="mb-4 h-10 w-full rounded-lg border px-3" value={blockReason} onChange={(e) => setBlockReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button kind="ghost" onClick={() => setBlock(false)}>Close</Button>
              <Button
                onClick={() => {
                  void api("/api/business/blocked-times", {
                    method: "POST",
                    body: JSON.stringify({
                      barberId: barberId || null,
                      startsAt: new Date(blockFrom).toISOString(),
                      endsAt: new Date(blockTo).toISOString(),
                      reason: blockReason,
                    }),
                  }).then(() => {
                    setBlock(false);
                    void load();
                  }).catch((e) => setToast(e instanceof Error ? e.message : "Could not block"));
                }}
              >
                Block
              </Button>
            </div>
            {blocked.length ? (
              <ul className="mt-4 text-sm">
                {blocked.map((b) => (
                  <li key={b.id} className="flex justify-between py-1">
                    <span>{b.reason} · {fmtClock(b.startsAt)}</span>
                    <button className="underline" onClick={() => void api(`/api/business/blocked-times/${b.id}`, { method: "DELETE" }).then(load)}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}
      <CreateAppointment
        open={create}
        onClose={() => setCreate(false)}
        presetDate={presetDate}
        presetStartsAt={presetStartsAt}
        onCreated={() => void load()}
      />
      <AppointmentDrawer id={openId} onClose={() => setOpenId(null)} onChanged={() => void load()} />
      {toast ? <Toast text={toast} onDone={() => setToast("")} /> : null}
      <div className="mt-3 flex items-center gap-2 text-xs text-[var(--color-muted)]">
        <Badge>Drag</Badge>
        Drop onto a time to reschedule. The server still validates overlaps.
      </div>
    </div>
  );
}
