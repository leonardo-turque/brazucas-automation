import { EventEmitter } from "node:events";
import type { InstanceStatus, OutboundMedia, OutboundText, SendResult, WhatsAppProvider } from "./types.js";

export const mockBus = new EventEmitter();

function qrSvg(seed: string) {
  const size = 25;
  let n = 0;
  for (let i = 0; i < seed.length; i++) n = (n * 33 + seed.charCodeAt(i)) >>> 0;
  const cells: string[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      n = (n * 1103515245 + 12345) >>> 0;
      const finder = (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);
      const on = finder ? x === 0 || y === 0 || x === 6 || y === 6 || (x > 1 && x < 5 && y > 1 && y < 5) || (x >= size - 7 && (x === size - 7 || x === size - 1 || y === 0 || y === 6 || (x > size - 6 && x < size - 2 && y > 1 && y < 5))) || (y >= size - 7 && (y === size - 7 || y === size - 1 || x === 0 || x === 6 || (y > size - 6 && y < size - 2 && x > 1 && x < 5))) : n % 3 !== 0;
      if (on) cells.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`);
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><g fill="#111">${cells.join("")}</g></svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

export class MockWhatsAppProvider implements WhatsAppProvider {
  readonly name = "mock" as const;
  private state: InstanceStatus = { state: "DISCONNECTED" };
  private sent: Array<{ to: string; text?: string; at: Date }> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  async sendText(input: OutboundText): Promise<SendResult> {
    const id = `mock-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.sent.push({ to: input.toJid, text: input.text, at: new Date() });
    mockBus.emit("outbound", { id, ...input });
    return { providerMessageId: id, raw: { mock: true } };
  }

  async sendMedia(input: OutboundMedia): Promise<SendResult> {
    const id = `mock-media-${Date.now()}`;
    mockBus.emit("outbound", { id, ...input });
    return { providerMessageId: id, raw: { mock: true } };
  }

  async getStatus(): Promise<InstanceStatus> {
    return { ...this.state };
  }

  async getQr(): Promise<{ qrBase64?: string }> {
    if (this.state.state === "QR") return { qrBase64: this.state.qrBase64 };
    return {};
  }

  async connect(): Promise<InstanceStatus> {
    this.state = { state: "CONNECTING" };
    mockBus.emit("connection", this.state);
    const qr = qrSvg(`brazucas-mock-${Date.now()}`);
    this.state = { state: "QR", qrBase64: qr };
    mockBus.emit("connection", this.state);
    if (this.timer) clearTimeout(this.timer);
    const auto = Number(process.env.MOCK_WHATSAPP_AUTO_CONNECT_MS ?? "12000");
    if (auto > 0) {
      this.timer = setTimeout(() => {
        this.state = { state: "CONNECTED", phone: "+15550000000", qrBase64: undefined };
        mockBus.emit("connection", this.state);
      }, auto);
    }
    return { ...this.state };
  }

  async disconnect(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.state = { state: "DISCONNECTED" };
    mockBus.emit("connection", this.state);
  }

  async ensureInstance(): Promise<void> {
    if (this.state.state === "DISCONNECTED") {
      this.state = { state: "DISCONNECTED" };
    }
  }

  completeConnection() {
    if (this.timer) clearTimeout(this.timer);
    this.state = { state: "CONNECTED", phone: "+15550000000" };
    mockBus.emit("connection", this.state);
    return this.state;
  }

  getSent() {
    return this.sent;
  }
}
