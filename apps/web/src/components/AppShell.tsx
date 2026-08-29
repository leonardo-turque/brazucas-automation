"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { NAV_ITEMS } from "@brazucas/shared";
import { FormEvent, useEffect, useMemo, useState } from "react";
import {
  Bell,
  CalendarPlus,
  Search,
} from "lucide-react";
import { api, customerName, fmtTime } from "@/lib/api";
import { subscribeRealtime } from "@/lib/realtime";
import { Button, Dialog, IconButton, Input } from "@/ui";
import { CreateAppointment } from "@/components/CreateAppointment";

type Note = { id: string; title: string; body: string; createdAt: string; readAt?: string | null };

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [cmd, setCmd] = useState(false);
  const [q, setQ] = useState("");
  const [search, setSearch] = useState<{ customers: unknown[]; appointments: unknown[]; conversations: unknown[] } | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [unread, setUnread] = useState(0);
  const [bell, setBell] = useState(false);
  const [create, setCreate] = useState(false);
  const [user, setUser] = useState<{ name: string; email: string } | null>(null);
  const today = useMemo(
    () => new Date().toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "long", month: "long", day: "numeric" }),
    [],
  );

  useEffect(() => {
    if (path === "/login") return;
    void api<{ user: { name: string; email: string } }>("/api/auth/me")
      .then((d) => setUser(d.user))
      .catch(() => {
        router.push("/login");
      });
    void api<{ items: Note[]; unread: number }>("/api/notifications").then((d) => {
      setNotes(d.items);
      setUnread(d.unread);
    });
    return subscribeRealtime((ev, data) => {
      if (ev === "notification.new") {
        const n = data as Note;
        setNotes((prev) => [n, ...prev].slice(0, 40));
        setUnread((u) => u + 1);
      }
    });
  }, [path, router]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmd(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function runSearch(e?: FormEvent) {
    e?.preventDefault();
    if (q.trim().length < 2) return;
    setSearch(await api(`/api/search?q=${encodeURIComponent(q.trim())}`));
  }

  if (path === "/login") return <>{children}</>;

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  return (
    <div className="flex min-h-screen bg-[var(--color-canvas)]">
      <aside className="sticky top-0 hidden h-screen w-[232px] shrink-0 flex-col bg-[var(--color-sidebar)] text-[var(--color-sidebar-text)] md:flex">
        <div className="px-5 py-6">
          <div className="font-display text-[28px] leading-none text-[var(--color-gold-2)]">Brazuca's</div>
          <div className="mt-1 text-[10px] uppercase tracking-[0.22em] text-[var(--color-sidebar-dim)]">Barber shop OS</div>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pb-6">
          {NAV_ITEMS.map((item) => {
            const active = item.href === "/" ? path === "/" : path.startsWith(item.href);
            return (
              <Link
                key={item.id}
                href={item.href}
                className={`block rounded-lg px-3 py-2 text-sm transition ${
                  active ? "bg-white/8 text-white" : "text-[var(--color-sidebar-dim)] hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-[var(--color-line)] bg-[var(--color-canvas)]/90 px-4 py-3 backdrop-blur md:px-8">
          <Link href="/" className="font-display text-xl text-[var(--color-ink)] md:hidden">
            Brazuca's
          </Link>
          <button
            onClick={() => setCmd(true)}
            className="hidden h-10 flex-1 items-center gap-2 rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-3 text-left text-sm text-[var(--color-muted)] md:flex"
          >
            <Search size={16} />
            Search customers, appointments…
            <span className="ml-auto text-[11px]">⌘K</span>
          </button>
          <IconButton className="md:hidden" onClick={() => setCmd(true)} aria-label="Search">
            <Search size={18} />
          </IconButton>
          <div className="hidden text-xs text-[var(--color-muted)] lg:block">{today}</div>
          <Button size="sm" kind="gold" onClick={() => setCreate(true)}>
            <CalendarPlus size={16} />
            New appointment
          </Button>
          <Link href="/inbox" className="hidden sm:block">
            <Button size="sm" kind="ghost">
              Open inbox
            </Button>
          </Link>
          <div className="relative">
            <IconButton onClick={() => setBell((v) => !v)} aria-label="Notifications">
              <Bell size={18} />
              {unread > 0 ? <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[var(--color-gold)]" /> : null}
            </IconButton>
            {bell ? (
              <div className="absolute right-0 top-11 z-40 w-80 rounded-xl border border-[var(--color-line)] bg-[var(--color-surface)] p-2 shadow-soft">
                <div className="flex items-center justify-between px-2 py-1 text-xs text-[var(--color-muted)]">
                  Notifications
                  <button
                    onClick={() => {
                      void api("/api/notifications/read-all", { method: "POST" });
                      setUnread(0);
                    }}
                  >
                    Mark all read
                  </button>
                </div>
                <div className="max-h-80 overflow-y-auto">
                  {notes.length === 0 ? <div className="p-4 text-sm text-[var(--color-muted)]">No notifications yet.</div> : null}
                  {notes.map((n) => (
                    <div key={n.id} className="rounded-lg px-3 py-2 hover:bg-[var(--color-canvas)]">
                      <div className="text-sm font-medium">{n.title}</div>
                      <div className="text-xs text-[var(--color-muted)]">{n.body}</div>
                      <div className="mt-1 text-[10px] text-[var(--color-muted)]">{fmtTime(n.createdAt)}</div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <button onClick={() => void logout()} className="rounded-full bg-[var(--color-ink)] px-3 py-1 text-xs text-[var(--color-gold-2)]">
            {user?.name?.split(" ")[0] ?? "Account"}
          </button>
        </header>
        <div className="flex gap-1 overflow-x-auto border-b border-[var(--color-line)] px-3 py-2 md:hidden">
          {NAV_ITEMS.map((item) => (
            <Link key={item.id} href={item.href} className={`whitespace-nowrap rounded-full px-3 py-1 text-xs ${path === item.href || (item.href !== "/" && path.startsWith(item.href)) ? "bg-[var(--color-ink)] text-white" : "bg-[var(--color-canvas-2)]"}`}>
              {item.label}
            </Link>
          ))}
        </div>
        <main className="min-w-0 flex-1 px-4 py-6 md:px-8">{children}</main>
      </div>
      <Dialog open={cmd} onClose={() => setCmd(false)} title="Search" wide>
        <form onSubmit={(e) => void runSearch(e)}>
          <Input autoFocus placeholder="Name, phone, appointment…" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        {search ? (
          <div className="mt-4 space-y-4 text-sm">
            <ResultGroup
              title="Customers"
              items={(search.customers as Array<{ id: string; displayName?: string; phone: string }>).map((c) => ({
                href: `/customers/${c.id}`,
                label: customerName(c),
                hint: c.phone,
              }))}
              onPick={() => setCmd(false)}
            />
            <ResultGroup
              title="Conversations"
              items={(search.conversations as Array<{ id: string; customer: { displayName?: string } }>).map((c) => ({
                href: `/inbox?c=${c.id}`,
                label: customerName(c.customer),
                hint: "Inbox",
              }))}
              onPick={() => setCmd(false)}
            />
            <ResultGroup
              title="Appointments"
              items={(search.appointments as Array<{ id: string; customer: { displayName?: string }; startsAt: string }>).map((a) => ({
                href: `/appointments?id=${a.id}`,
                label: customerName(a.customer),
                hint: fmtTime(a.startsAt),
              }))}
              onPick={() => setCmd(false)}
            />
          </div>
        ) : (
          <p className="mt-4 text-sm text-[var(--color-muted)]">Type at least two characters.</p>
        )}
      </Dialog>
      <CreateAppointment open={create} onClose={() => setCreate(false)} />
    </div>
  );
}

function ResultGroup({
  title,
  items,
  onPick,
}: {
  title: string;
  items: Array<{ href: string; label: string; hint?: string }>;
  onPick: () => void;
}) {
  if (!items.length) return null;
  return (
    <div>
      <div className="mb-1 text-xs uppercase tracking-wide text-[var(--color-muted)]">{title}</div>
      {items.map((i) => (
        <Link key={i.href} href={i.href} onClick={onPick} className="flex items-center justify-between rounded-lg px-2 py-2 hover:bg-[var(--color-canvas)]">
          <span>{i.label}</span>
          <span className="text-xs text-[var(--color-muted)]">{i.hint}</span>
        </Link>
      ))}
    </div>
  );
}
