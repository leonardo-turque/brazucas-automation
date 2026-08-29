"use client";

import { useEffect, useState } from "react";
import { api, fmtTime } from "@/lib/api";
import { subscribeRealtime } from "@/lib/realtime";
import { Button, EmptyState, PageHeader, Surface } from "@/ui";

type Wa = {
  status: string;
  phone: string | null;
  lastConnectedAt: string | null;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  qr: string | null;
  error: string | null;
};

const STEPS = [
  "Open WhatsApp on your phone",
  "Go to Settings → Linked devices",
  "Tap Link a device",
  "Scan this QR code",
];

export default function WhatsAppPage() {
  const [data, setData] = useState<Wa | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function load() {
    const next = await api<Wa>("/api/whatsapp");
    setData(next);
    return next;
  }

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), 2500);
    const unsub = subscribeRealtime((ev) => {
      if (ev === "whatsapp.status") void load();
    });
    return () => {
      clearInterval(t);
      unsub();
    };
  }, []);

  useEffect(() => {
    if (data?.status === "QR" || data?.status === "CONNECTING") setRefreshing(!data.qr);
    else setRefreshing(false);
  }, [data]);

  async function connect() {
    setBusy(true);
    try {
      await api("/api/whatsapp/connect", { method: "POST" });
      await load();
    } catch (e) {
      await load();
    } finally {
      setBusy(false);
    }
  }

  const status = data?.status ?? "DISCONNECTED";
  const connected = status === "CONNECTED";

  return (
    <div>
      <PageHeader title="WhatsApp" subtitle="The shop line. Scan once — customers write here, the assistant answers." />
      <Surface className="mx-auto max-w-2xl p-8 text-center">
        {connected ? (
          <>
            <div className="text-xs uppercase tracking-[0.2em] text-[var(--color-ok)]">Connected</div>
            <div className="mt-2 font-display text-4xl">WhatsApp Connected</div>
            <p className="mt-3 text-[var(--color-muted)]">{data?.phone ?? "Shop line"}</p>
            <dl className="mx-auto mt-6 max-w-sm space-y-2 text-left text-sm">
              <div className="flex justify-between"><span>Last connected</span><span>{fmtTime(data?.lastConnectedAt)}</span></div>
              <div className="flex justify-between"><span>Last inbound</span><span>{fmtTime(data?.lastInboundAt)}</span></div>
              <div className="flex justify-between"><span>Last outbound</span><span>{fmtTime(data?.lastOutboundAt)}</span></div>
            </dl>
            <div className="mt-6 flex justify-center gap-2">
              <Button kind="ghost" onClick={() => void connect()}>Reconnect</Button>
              <Button kind="danger" onClick={() => void api("/api/whatsapp/disconnect", { method: "POST" }).then(load)}>Disconnect</Button>
            </div>
          </>
        ) : (
          <>
            <div className="font-display text-3xl">
              {status === "QR" ? "Scan to connect" : status === "CONNECTING" ? "Connecting…" : status === "RECONNECT_REQUIRED" ? "Reconnect required" : "Not connected"}
            </div>
            <p className="mx-auto mt-2 max-w-md text-sm text-[var(--color-muted)]">
              {data?.error ?? "Link the shop WhatsApp so the inbox and assistant can receive customers."}
            </p>
            <ol className="mx-auto mt-6 max-w-sm space-y-1 text-left text-sm text-[var(--color-ink-soft)]">
              {STEPS.map((s, i) => (
                <li key={s}><span className="mr-2 text-[var(--color-gold)]">{i + 1}.</span>{s}</li>
              ))}
            </ol>
            <div className="mx-auto mt-6 flex h-64 w-64 items-center justify-center rounded-2xl border border-[var(--color-line)] bg-white">
              {refreshing ? <span className="text-sm text-[var(--color-muted)]">Refreshing QR…</span> : null}
              {data?.qr ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img alt="WhatsApp QR" className="h-56 w-56" src={data.qr.startsWith("data:") || data.qr.startsWith("http") ? data.qr : `data:image/png;base64,${data.qr}`} />
              ) : (
                !refreshing ? <EmptyState title="No QR yet" body="Tap Connect WhatsApp." /> : null
              )}
            </div>
            <Button className="mt-6" kind="gold" disabled={busy} onClick={() => void connect()}>
              {busy ? "Working…" : "Connect WhatsApp"}
            </Button>
          </>
        )}
      </Surface>
    </div>
  );
}
