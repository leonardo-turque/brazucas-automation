import { createHash } from "node:crypto";
import type { NormalizedEvent, NormalizedInboundMessage } from "./types.js";

function hashId(parts: unknown[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 40);
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function pickData(body: Record<string, unknown>): Record<string, unknown> {
  const data = body.data ?? body.payload ?? body.message ?? body;
  if (Array.isArray(data)) return asRecord(data[0]);
  return asRecord(data);
}

function extractText(message: Record<string, unknown>): { type: NormalizedInboundMessage["type"]; text?: string; caption?: string; mediaId?: string; mimeType?: string; fileName?: string } {
  if (typeof message.conversation === "string") return { type: "TEXT", text: message.conversation };
  const ext = asRecord(message.extendedTextMessage);
  if (typeof ext.text === "string") return { type: "TEXT", text: ext.text };
  const img = asRecord(message.imageMessage);
  if (Object.keys(img).length) {
    return {
      type: "IMAGE",
      caption: typeof img.caption === "string" ? img.caption : undefined,
      mediaId: typeof img.url === "string" ? img.url : undefined,
      mimeType: typeof img.mimetype === "string" ? img.mimetype : "image/jpeg",
    };
  }
  const aud = asRecord(message.audioMessage);
  if (Object.keys(aud).length) {
    return {
      type: "AUDIO",
      mediaId: typeof aud.url === "string" ? aud.url : undefined,
      mimeType: typeof aud.mimetype === "string" ? aud.mimetype : "audio/ogg",
    };
  }
  const doc = asRecord(message.documentMessage);
  if (Object.keys(doc).length) {
    return {
      type: "DOCUMENT",
      caption: typeof doc.caption === "string" ? doc.caption : undefined,
      mediaId: typeof doc.url === "string" ? doc.url : undefined,
      mimeType: typeof doc.mimetype === "string" ? doc.mimetype : undefined,
      fileName: typeof doc.fileName === "string" ? doc.fileName : undefined,
    };
  }
  const loc = asRecord(message.locationMessage);
  if (Object.keys(loc).length) return { type: "LOCATION", text: [loc.degreesLatitude, loc.degreesLongitude].filter(Boolean).join(", ") };
  const cta = asRecord(message.contactMessage);
  if (Object.keys(cta).length) return { type: "CONTACT", text: typeof cta.displayName === "string" ? cta.displayName : "contact" };
  if (typeof message.text === "string") return { type: "TEXT", text: message.text };
  if (typeof message.body === "string") return { type: "TEXT", text: message.body };
  return { type: "UNKNOWN" };
}

function mapStatus(raw: unknown): NormalizedEvent["kind"] extends never ? never : "PENDING" | "SENT" | "DELIVERED" | "READ" | "FAILED" {
  const s = String(raw ?? "").toUpperCase();
  if (s.includes("READ") || s === "READ") return "READ";
  if (s.includes("DELIV") || s === "SERVER_ACK" || s === "DELIVERY_ACK") return "DELIVERED";
  if (s.includes("FAIL") || s.includes("ERROR")) return "FAILED";
  if (s.includes("PENDING")) return "PENDING";
  return "SENT";
}

function mapConnection(raw: unknown): "DISCONNECTED" | "CONNECTING" | "QR" | "CONNECTED" | "RECONNECTING" {
  const s = String(raw ?? "").toLowerCase();
  if (s.includes("open") || s.includes("connected") || s === "close" && false) return "CONNECTED";
  if (s === "open" || s === "connected") return "CONNECTED";
  if (s.includes("qr")) return "QR";
  if (s.includes("reconnect") || s.includes("connecting")) return "CONNECTING";
  if (s.includes("close") || s.includes("disconnect")) return "DISCONNECTED";
  return "DISCONNECTED";
}

export function normalizeWebhook(body: unknown, headers: Record<string, string | string[] | undefined> = {}): NormalizedEvent {
  const root = asRecord(body);
  const eventRaw = String(root.event ?? root.type ?? headers["x-event"] ?? "unknown");
  const event = eventRaw.toUpperCase().replace(/[.\s]/g, "_");
  const instanceName = String(root.instance ?? root.instanceName ?? asRecord(root.apikey).instance ?? "unknown");
  const data = pickData(root);

  if (event.includes("QR")) {
    const qr = asRecord(data.qrcode ?? data);
    const qrBase64 = typeof qr.base64 === "string" ? qr.base64 : typeof data.qrcode === "string" ? data.qrcode : undefined;
    return {
      kind: "connection",
      connection: {
        eventId: hashId(["qr", instanceName, qrBase64?.slice(0, 24), root.date_time]),
        instanceName,
        state: "QR",
        qrBase64,
      },
    };
  }

  if (event.includes("CONNECTION") && !event.includes("MESSAGE")) {
    const stateRaw = data.state ?? data.status ?? asRecord(data.instance).state ?? asRecord(data.wuid).state;
    return {
      kind: "connection",
      connection: {
        eventId: hashId(["conn", instanceName, stateRaw, root.date_time]),
        instanceName,
        state: mapConnection(stateRaw),
        phone: typeof data.wuid === "string" ? data.wuid : typeof data.phone === "string" ? data.phone : undefined,
        error: typeof data.statusReason === "string" ? data.statusReason : undefined,
      },
    };
  }

  if (event.includes("UPDATE") && (event.includes("MESSAGE") || event.includes("SEND"))) {
    const key = asRecord(data.key);
    const providerMessageId = String(key.id ?? data.id ?? "");
    return {
      kind: "status",
      status: {
        eventId: hashId(["status", instanceName, providerMessageId, data.status, root.date_time]),
        eventType: event,
        instanceName,
        providerMessageId,
        status: mapStatus(data.status),
        timestamp: ts(data.messageTimestamp ?? root.date_time),
      },
    };
  }

  if (event.includes("MESSAGE") || event === "MESSAGES_UPSERT" || event === "SEND_MESSAGE") {
    const key = asRecord(data.key);
    const message = asRecord(data.message);
    const extracted = extractText(message);
    const fromMe = Boolean(key.fromMe ?? data.fromMe);
    const chatJid = String(key.remoteJid ?? data.remoteJid ?? data.sender ?? "");
    const providerMessageId = String(key.id ?? data.id ?? hashId([chatJid, data.messageTimestamp, extracted.text]));
    const context = asRecord(message.extendedTextMessage ?? message);
    const contextInfo = asRecord(context.contextInfo ?? message.contextInfo);
    const quoted = asRecord(contextInfo.quotedMessage);
    const quotedId = typeof asRecord(contextInfo).stanzaId === "string" ? String(contextInfo.stanzaId) : undefined;
    return {
      kind: "message",
      message: {
        eventId: hashId(["msg", instanceName, providerMessageId]),
        eventType: event,
        instanceName,
        providerMessageId,
        fromMe,
        chatJid,
        senderJid: fromMe ? String(root.sender ?? chatJid) : chatJid,
        senderName: typeof data.pushName === "string" ? data.pushName : undefined,
        timestamp: ts(data.messageTimestamp ?? root.date_time),
        type: extracted.type,
        text: extracted.text,
        caption: extracted.caption,
        mediaId: extracted.mediaId,
        mimeType: extracted.mimeType,
        fileName: extracted.fileName,
        quotedId,
        raw: quoted && Object.keys(quoted).length ? { quoted } : undefined,
      },
    };
  }

  return { kind: "ignored", eventType: event, eventId: hashId(["ignored", event, instanceName, root.date_time]) };
}

function ts(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === "number") return new Date(value > 1e12 ? value : value * 1000);
  if (typeof value === "string" && /^\d+$/.test(value)) {
    const n = Number(value);
    return new Date(n > 1e12 ? n : n * 1000);
  }
  if (typeof value === "string") {
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}

export function jidToPhone(jid: string): string {
  const user = jid.split("@")[0] ?? jid;
  const digits = user.replace(/\D/g, "");
  return digits ? `+${digits}` : jid;
}

export function phoneToJid(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (phone.includes("@")) return phone;
  return `${digits}@s.whatsapp.net`;
}
