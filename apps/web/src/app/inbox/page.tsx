"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { api, customerName, fmtClock, fmtTime, initials } from "@/lib/api";
import { subscribeRealtime } from "@/lib/realtime";
import { Avatar, Badge, Button, EmptyState, Input, Tabs } from "@/ui";
import { CreateAppointment } from "@/components/CreateAppointment";

type Customer = {
  id: string;
  phone: string;
  displayName: string | null;
  preferredName: string | null;
  preferredLanguage: string;
  notes: string | null;
  firstContactAt: string;
  lastContactAt: string;
};
type Conversation = {
  id: string;
  state: string;
  unreadCount: number;
  lastMessagePreview: string | null;
  lastMessageAt: string | null;
  language: string | null;
  suggestedReply: string | null;
  handoffReason: string | null;
  customer: Customer;
  upcomingAppointment: { id: string; startsAt: string } | null;
};
type Message = {
  id: string;
  direction: string;
  textContent: string | null;
  messageType: string;
  providerTimestamp: string;
  aiGenerated: boolean;
  humanGenerated: boolean;
  status: string;
  mediaCaption?: string | null;
};

const FILTERS = [
  { id: "all", label: "All" },
  { id: "unread", label: "Unread" },
  { id: "ai", label: "AI handling" },
  { id: "human", label: "Human handling" },
  { id: "attention", label: "Needs attention" },
  { id: "booked", label: "Booked" },
];

export default function InboxPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-[var(--color-muted)]">Loading inbox…</div>}>
      <InboxInner />
    </Suspense>
  );
}

function InboxInner() {
  const params = useSearchParams();
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Conversation[]>([]);
  const [active, setActive] = useState<string | null>(params.get("c"));
  const [thread, setThread] = useState<{
    conversation: Conversation;
    customer: Customer;
    messages: Message[];
    appointments: Array<{ id: string; startsAt: string; status: string; serviceId: string }>;
  } | null>(null);
  const [activity, setActivity] = useState<Array<{ at: string; title: string; detail?: string }>>([]);
  const [draft, setDraft] = useState("");
  const [create, setCreate] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  async function loadList() {
    const data = await api<{ items: Conversation[] }>(`/api/conversations?filter=${filter}&q=${encodeURIComponent(q)}`);
    setItems(data.items);
  }

  async function open(id: string) {
    setActive(id);
    const data = await api<{ conversation: Conversation; customer: Customer; messages: Message[]; appointments: Array<{ id: string; startsAt: string; status: string; serviceId: string }> }>(
      `/api/conversations/${id}`,
    );
    setThread({ ...data, conversation: { ...data.conversation, customer: data.customer } });
    const act = await api<{ items: Array<{ at: string; title: string; detail?: string }> }>(`/api/conversations/${id}/activity`);
    setActivity(act.items);
    await api(`/api/conversations/${id}/read`, { method: "POST" });
    await loadList();
  }

  useEffect(() => {
    void loadList();
    return subscribeRealtime((ev) => {
      if (ev === "message.new" || ev === "conversation.state" || ev === "message.status") {
        void loadList();
        if (active) void open(active);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, q, active]);

  useEffect(() => {
    if (params.get("c")) void open(params.get("c")!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [thread?.messages.length]);

  async function send() {
    if (!active || !draft.trim()) return;
    const text = draft;
    setDraft("");
    await api(`/api/conversations/${active}/messages`, { method: "POST", body: JSON.stringify({ text }) });
    await open(active);
  }

  const handling = thread?.conversation.state === "AI_ACTIVE";

  return (
    <div className="flex h-[calc(100vh-7rem)] min-h-[520px] overflow-hidden rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)]">
      <aside className={`${active ? "hidden md:flex" : "flex"} w-full flex-col border-r border-[var(--color-line)] md:w-80`}>
        <div className="p-3">
          <Input placeholder="Search inbox" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="mt-2 overflow-x-auto">
            <Tabs value={filter} onChange={setFilter} items={FILTERS} />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          {items.length === 0 ? (
            <EmptyState title="No conversations yet." body="Connect WhatsApp to begin receiving customers." />
          ) : (
            items.map((c) => (
              <button
                key={c.id}
                onClick={() => void open(c.id)}
                className={`flex w-full gap-3 border-b border-[var(--color-line)] px-3 py-3 text-left ${active === c.id ? "bg-[var(--color-gold-soft)]" : ""}`}
              >
                <Avatar name={customerName(c.customer)} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium">{customerName(c.customer)}</span>
                    {c.unreadCount > 0 ? <Badge tone="gold">{c.unreadCount}</Badge> : null}
                  </div>
                  <div className="truncate text-xs text-[var(--color-muted)]">{c.customer.phone}</div>
                  <div className="truncate text-sm">{c.lastMessagePreview}</div>
                  <div className="mt-1 flex gap-1">
                    <Badge tone={c.state === "AI_ACTIVE" ? "ok" : "warn"}>{c.state === "AI_ACTIVE" ? "AI" : "You"}</Badge>
                    {c.language ? <Badge>{c.language.toUpperCase()}</Badge> : null}
                    {c.upcomingAppointment ? <Badge tone="gold">Booked</Badge> : null}
                  </div>
                </div>
                <div className="text-[10px] text-[var(--color-muted)]">{fmtClock(c.lastMessageAt)}</div>
              </button>
            ))
          )}
        </div>
      </aside>
      <section className={`${active ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col`}>
        {!thread ? (
          <EmptyState title="Select a conversation" body="Inbox is the heart of the shop line." />
        ) : (
          <>
            <header className="flex items-center justify-between gap-3 border-b border-[var(--color-line)] px-4 py-3">
              <div>
                <button className="mr-2 text-sm md:hidden" onClick={() => setActive(null)}>
                  ←
                </button>
                <div className="font-medium">{customerName(thread.customer)}</div>
                <div className="text-xs text-[var(--color-muted)]">{handling ? "AI handling" : "You are handling this conversation"}</div>
              </div>
              {handling ? (
                <Button
                  size="sm"
                  onClick={() => void api(`/api/conversations/${thread.conversation.id}/takeover`, { method: "POST" }).then(() => open(thread.conversation.id))}
                >
                  Take over
                </Button>
              ) : (
                <Button
                  size="sm"
                  kind="ghost"
                  onClick={() => void api(`/api/conversations/${thread.conversation.id}/release`, { method: "POST" }).then(() => open(thread.conversation.id))}
                >
                  Return to AI
                </Button>
              )}
            </header>
            <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
              {thread.messages.map((m) => {
                const mine = m.direction === "OUTBOUND";
                return (
                  <div key={m.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                    <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${mine ? "bg-[var(--color-ink)] text-[var(--color-surface)]" : "bg-[var(--color-canvas-2)]"}`}>
                      <div>{m.textContent || m.mediaCaption || `[${m.messageType}]`}</div>
                      <div className={`mt-1 flex gap-2 text-[10px] ${mine ? "text-white/50" : "text-[var(--color-muted)]"}`}>
                        <span>{fmtClock(m.providerTimestamp)}</span>
                        {m.aiGenerated ? <span>AI</span> : m.humanGenerated ? <span>Human</span> : null}
                        {mine ? <span>{m.status}</span> : null}
                      </div>
                    </div>
                  </div>
                );
              })}
              <div ref={bottom} />
            </div>
            <form
              className="flex gap-2 border-t border-[var(--color-line)] p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <Input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Write a reply…" />
              <Button type="submit">Send</Button>
            </form>
          </>
        )}
      </section>
      <aside className="hidden w-80 flex-col border-l border-[var(--color-line)] xl:flex">
        {thread ? (
          <div className="overflow-y-auto p-4">
            <Avatar name={customerName(thread.customer)} size="lg" />
            <div className="mt-3 font-display text-2xl">{customerName(thread.customer)}</div>
            <div className="text-sm text-[var(--color-muted)]">{thread.customer.phone}</div>
            <div className="mt-2 flex gap-1">
              <Badge>{thread.customer.preferredLanguage.toUpperCase()}</Badge>
            </div>
            <dl className="mt-4 space-y-2 text-sm">
              <div>
                First contact <div className="text-[var(--color-muted)]">{fmtTime(thread.customer.firstContactAt)}</div>
              </div>
              <div>
                Upcoming
                <div className="text-[var(--color-muted)]">
                  {thread.appointments.find((a) => a.status === "CONFIRMED" || a.status === "PENDING")
                    ? fmtTime(thread.appointments.find((a) => a.status === "CONFIRMED" || a.status === "PENDING")!.startsAt)
                    : "None"}
                </div>
              </div>
            </dl>
            <div className="mt-4 flex flex-col gap-2">
              <Button size="sm" onClick={() => setCreate(true)}>
                Create appointment
              </Button>
              <a href={`/customers/${thread.customer.id}`}>
                <Button size="sm" kind="ghost" className="w-full">
                  Open customer profile
                </Button>
              </a>
            </div>
            <FieldNotes id={thread.customer.id} notes={thread.customer.notes} onSaved={() => open(thread.conversation.id)} />
            <div className="mt-6">
              <div className="text-xs uppercase tracking-wide text-[var(--color-muted)]">Appointments</div>
              <ul className="mt-2 space-y-1 text-sm">
                {thread.appointments.length === 0 ? <li className="text-[var(--color-muted)]">No visits yet.</li> : null}
                {thread.appointments.slice(0, 8).map((a) => (
                  <li key={a.id}>{fmtTime(a.startsAt)} · {a.status}</li>
                ))}
              </ul>
            </div>
            <div className="mt-6">
              <div className="text-xs uppercase tracking-wide text-[var(--color-muted)]">What the assistant did</div>
              <ul className="mt-2 space-y-2 text-sm">
                {activity.length === 0 ? <li className="text-[var(--color-muted)]">No activity yet.</li> : null}
                {activity.map((a, i) => (
                  <li key={i}>
                    <div>{a.title}</div>
                    {a.detail ? <div className="text-xs text-[var(--color-muted)]">{a.detail}</div> : null}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        ) : null}
      </aside>
      <CreateAppointment open={create} onClose={() => setCreate(false)} presetCustomerId={thread?.customer.id} />
    </div>
  );
}

function FieldNotes({ id, notes, onSaved }: { id: string; notes: string | null; onSaved: () => void }) {
  const [v, setV] = useState(notes ?? "");
  return (
    <div className="mt-4">
      <div className="text-xs uppercase tracking-wide text-[var(--color-muted)]">Notes</div>
      <textarea
        className="mt-1 h-24 w-full rounded-lg border border-[var(--color-line-strong)] p-2 text-sm"
        value={v}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => void api(`/api/customers/${id}`, { method: "PATCH", body: JSON.stringify({ notes: v }) }).then(onSaved)}
      />
    </div>
  );
}

void initials;
