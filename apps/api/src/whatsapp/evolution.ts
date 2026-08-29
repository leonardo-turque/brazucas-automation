import { loadConfig } from "../config.js";
import { log } from "../lib/logger.js";
import type { InstanceStatus, OutboundMedia, OutboundText, SendResult, WhatsAppProvider } from "./types.js";
import { phoneToJid } from "./normalize.js";

type PathSet = {
  create: string;
  connect: (name: string) => string;
  qr: (name: string) => string;
  status: (name: string) => string;
  sendText: (name: string) => string;
  sendMedia: (name: string) => string;
  webhook: (name: string) => string;
  fetchInstances: string;
};

const EVO_GO: PathSet = {
  create: "/instance/create",
  connect: (n) => `/instance/connect/${n}`,
  qr: (n) => `/instance/${n}/qrcode`,
  status: (n) => `/instance/connectionState/${n}`,
  sendText: (n) => `/message/sendText/${n}`,
  sendMedia: (n) => `/message/sendMedia/${n}`,
  webhook: (n) => `/webhook/set/${n}`,
  fetchInstances: "/instance/all",
};

const EVOLUTION: PathSet = {
  create: "/instance/create",
  connect: (n) => `/instance/connect/${n}`,
  qr: (n) => `/instance/connect/${n}`,
  status: (n) => `/instance/connectionState/${n}`,
  sendText: (n) => `/message/sendText/${n}`,
  sendMedia: (n) => `/message/sendMedia/${n}`,
  webhook: (n) => `/webhook/set/${n}`,
  fetchInstances: "/instance/fetchInstances",
};

async function request(url: string, apiKey: string, init: RequestInit & { timeoutMs?: number } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 20000);
  try {
    const res = await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: {
        apikey: apiKey,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    if (!res.ok) {
      throw new Error(`Evolution HTTP ${res.status} ${url}: ${text.slice(0, 400)}`);
    }
    return json;
  } finally {
    clearTimeout(t);
  }
}

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

export class EvolutionCompatibleProvider implements WhatsAppProvider {
  readonly name: "evo-go" | "evolution";
  private paths: PathSet;
  private base: string;
  private key: string;
  private instance: string;

  constructor(kind: "evo-go" | "evolution") {
    const cfg = loadConfig();
    this.name = kind;
    this.paths = kind === "evo-go" ? EVO_GO : EVOLUTION;
    this.base = cfg.EVOLUTION_API_URL.replace(/\/$/, "");
    this.key = cfg.EVOLUTION_API_KEY;
    this.instance = cfg.EVOLUTION_INSTANCE;
  }

  private url(path: string) {
    return `${this.base}${path}`;
  }

  async sendText(input: OutboundText): Promise<SendResult> {
    const number = input.toJid.replace(/@.*/, "");
    const body = {
      number,
      text: input.text,
      textMessage: { text: input.text },
      ...(input.quotedId ? { quoted: { key: { id: input.quotedId } } } : {}),
    };
    const json = rec(
      await request(this.url(this.paths.sendText(this.instance)), this.key, {
        method: "POST",
        body: JSON.stringify(body),
      }),
    );
    const key = rec(json.key ?? rec(json.data).key);
    const id = String(key.id ?? json.keyId ?? `out-${Date.now()}`);
    return { providerMessageId: id, raw: json };
  }

  async sendMedia(input: OutboundMedia): Promise<SendResult> {
    const number = input.toJid.replace(/@.*/, "");
    const json = rec(
      await request(this.url(this.paths.sendMedia(this.instance)), this.key, {
        method: "POST",
        body: JSON.stringify({
          number,
          mediatype: input.kind,
          mimetype: input.mimetype,
          caption: input.caption,
          fileName: input.fileName,
          media: input.mediaUrl ?? input.mediaBase64,
        }),
      }),
    );
    const key = rec(json.key ?? rec(json.data).key);
    return { providerMessageId: String(key.id ?? `out-${Date.now()}`), raw: json };
  }

  async getStatus(): Promise<InstanceStatus> {
    try {
      const json = rec(await request(this.url(this.paths.status(this.instance)), this.key, { method: "GET" }));
      const nested = rec(json.instance ?? json.data ?? json);
      const stateRaw = String(nested.state ?? nested.status ?? json.state ?? "").toLowerCase();
      const state: InstanceStatus["state"] =
        stateRaw.includes("open") || stateRaw === "connected"
          ? "CONNECTED"
          : stateRaw.includes("qr")
            ? "QR"
            : stateRaw.includes("connect")
              ? "CONNECTING"
              : "DISCONNECTED";
      return {
        state,
        phone: typeof nested.owner === "string" ? nested.owner : typeof nested.wuid === "string" ? nested.wuid : undefined,
      };
    } catch (err) {
      log.warn("whatsapp_status_failed", { error: err instanceof Error ? err.message : String(err) });
      return { state: "DISCONNECTED", lastError: err instanceof Error ? err.message : String(err) };
    }
  }

  async getQr(): Promise<{ qrBase64?: string; pairingCode?: string }> {
    const attempts = [this.paths.qr(this.instance), this.paths.connect(this.instance)];
    for (const path of attempts) {
      try {
        const json = rec(await request(this.url(path), this.key, { method: "GET" }));
        const qr = rec(json.qrcode ?? json.data ?? json);
        const base64 =
          typeof qr.base64 === "string"
            ? qr.base64
            : typeof json.base64 === "string"
              ? json.base64
              : typeof qr.code === "string" && qr.code.startsWith("data:image")
                ? qr.code
                : undefined;
        if (base64) return { qrBase64: base64 };
      } catch {
        continue;
      }
    }
    return {};
  }

  async connect(): Promise<InstanceStatus> {
    try {
      await request(this.url(this.paths.connect(this.instance)), this.key, { method: "GET" });
    } catch (err) {
      log.warn("whatsapp_connect_call_failed", { error: err instanceof Error ? err.message : String(err) });
    }
    const qr = await this.getQr();
    const status = await this.getStatus();
    if (qr.qrBase64 && status.state !== "CONNECTED") return { ...status, state: "QR", qrBase64: qr.qrBase64 };
    return { ...status, qrBase64: qr.qrBase64 };
  }

  async disconnect(): Promise<void> {
    try {
      await request(this.url(`/instance/logout/${this.instance}`), this.key, { method: "DELETE" });
    } catch {
      await request(this.url(`/instance/logout/${this.instance}`), this.key, { method: "POST" }).catch(() => undefined);
    }
  }

  async ensureInstance(webhookUrl: string): Promise<void> {
    try {
      await request(this.url(this.paths.fetchInstances), this.key, { method: "GET" });
    } catch (err) {
      log.warn("whatsapp_list_instances_failed", { error: err instanceof Error ? err.message : String(err) });
    }
    try {
      await request(this.url(this.paths.create), this.key, {
        method: "POST",
        body: JSON.stringify({
          instanceName: this.instance,
          integration: "WHATSAPP-BAILEYS",
          qrcode: true,
        }),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes("already") && !msg.includes("409") && !msg.includes("exist")) {
        log.warn("whatsapp_create_instance", { error: msg });
      }
    }
    const webhookBodies = [
      {
        url: webhookUrl,
        webhook: { url: webhookUrl, byEvents: false, base64: false },
        webhook_by_events: false,
        events: [
          "QRCODE_UPDATED",
          "CONNECTION_UPDATE",
          "MESSAGES_UPSERT",
          "MESSAGES_UPDATE",
          "SEND_MESSAGE",
          "QRCODE",
          "CONNECTION",
          "MESSAGE",
          "READ_RECEIPT",
        ],
      },
    ];
    for (const body of webhookBodies) {
      try {
        await request(this.url(this.paths.webhook(this.instance)), this.key, {
          method: "POST",
          body: JSON.stringify(body),
        });
        break;
      } catch (err) {
        log.warn("whatsapp_set_webhook_failed", { error: err instanceof Error ? err.message : String(err) });
      }
    }
  }
}

export function jidOrPhone(to: string) {
  return phoneToJid(to);
}
