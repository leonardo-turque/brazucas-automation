export type NormalizedInboundMessage = {
  eventId: string;
  eventType: string;
  instanceName: string;
  providerMessageId: string;
  fromMe: boolean;
  chatJid: string;
  senderJid: string;
  senderName?: string;
  timestamp: Date;
  type: "TEXT" | "IMAGE" | "AUDIO" | "DOCUMENT" | "CONTACT" | "STICKER" | "LOCATION" | "UNKNOWN";
  text?: string;
  caption?: string;
  mediaId?: string;
  mimeType?: string;
  fileSize?: number;
  fileName?: string;
  quotedId?: string;
  raw: unknown;
};

export type NormalizedStatusEvent = {
  eventId: string;
  eventType: string;
  instanceName: string;
  providerMessageId: string;
  status: "PENDING" | "SENT" | "DELIVERED" | "READ" | "FAILED";
  timestamp: Date;
};

export type ConnectionSnapshot = {
  eventId: string;
  instanceName: string;
  state: "DISCONNECTED" | "CONNECTING" | "QR" | "CONNECTED" | "RECONNECTING" | "ERROR";
  qrBase64?: string;
  phone?: string;
  error?: string;
};

export type OutboundText = {
  toJid: string;
  text: string;
  quotedId?: string;
};

export type OutboundMedia = {
  toJid: string;
  mediaUrl?: string;
  mediaBase64?: string;
  mimetype?: string;
  caption?: string;
  fileName?: string;
  kind: "image" | "document" | "audio";
};

export type SendResult = {
  providerMessageId: string;
  raw: unknown;
};

export type InstanceStatus = {
  state: ConnectionSnapshot["state"];
  phone?: string;
  qrBase64?: string;
  lastError?: string;
};

export interface WhatsAppProvider {
  readonly name: "mock" | "evo-go" | "evolution";
  sendText(input: OutboundText): Promise<SendResult>;
  sendMedia(input: OutboundMedia): Promise<SendResult>;
  getStatus(): Promise<InstanceStatus>;
  getQr(): Promise<{ qrBase64?: string; pairingCode?: string }>;
  connect(): Promise<InstanceStatus>;
  disconnect(): Promise<void>;
  ensureInstance(webhookUrl: string): Promise<void>;
}

export type NormalizedEvent =
  | { kind: "message"; message: NormalizedInboundMessage }
  | { kind: "status"; status: NormalizedStatusEvent }
  | { kind: "connection"; connection: ConnectionSnapshot }
  | { kind: "ignored"; eventType: string; eventId: string };
