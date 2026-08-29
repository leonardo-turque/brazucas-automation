export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/backend${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/api/auth/") && window.location.pathname !== "/login") {
    window.location.href = "/login";
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function fmtTime(iso: string | Date | null | undefined) {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return d.toLocaleString("en-US", {
    timeZone: "America/Los_Angeles",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function fmtClock(iso: string | Date | null | undefined) {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return d.toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });
}

export function fmtDay(iso: string | Date | null | undefined) {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  return d.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric" });
}

export function money(cents: number | null | undefined) {
  if (cents == null) return "—";
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function initials(name?: string | null) {
  const parts = (name || "?").trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
}

export function customerName(c?: { preferredName?: string | null; displayName?: string | null; phone?: string } | null) {
  return c?.preferredName || c?.displayName || c?.phone || "Customer";
}

export const SHOP_TZ = "America/Los_Angeles";

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

export function shopDateKey(d: Date = new Date()) {
  return d.toLocaleDateString("en-CA", { timeZone: SHOP_TZ });
}

export function shopMinutes(iso: string | Date) {
  const d = typeof iso === "string" ? new Date(iso) : iso;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: SHOP_TZ,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

export function shopWallToIso(dateKey: string, minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  let t = Date.parse(`${dateKey}T${pad2(h)}:${pad2(m)}:00Z`);
  for (let i = 0; i < 8; i++) {
    const cur = new Date(t);
    const key = shopDateKey(cur);
    const mins = shopMinutes(cur);
    const keyDiff = Date.parse(`${dateKey}T00:00:00Z`) - Date.parse(`${key}T00:00:00Z`);
    const diff = keyDiff + (minutes - mins) * 60000;
    if (Math.abs(diff) < 1000) break;
    t += diff;
  }
  return new Date(t).toISOString();
}

export function addDateKey(dateKey: string, days: number) {
  const [y, mo, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, mo - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function mondayOf(dateKey: string) {
  const noon = shopWallToIso(dateKey, 12 * 60);
  const wd = new Date(noon).toLocaleDateString("en-US", { timeZone: SHOP_TZ, weekday: "short" });
  const offset = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 }[wd] ?? 0;
  return addDateKey(dateKey, -offset);
}
