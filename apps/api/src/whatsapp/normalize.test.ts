import { describe, expect, it } from "vitest";
import { normalizeWebhook } from "./normalize.js";

describe("normalizeWebhook", () => {
  it("normalizes Evolution MESSAGES_UPSERT", () => {
    const ev = normalizeWebhook({
      event: "MESSAGES_UPSERT",
      instance: "brazucas",
      data: {
        key: { remoteJid: "15555550100@s.whatsapp.net", fromMe: false, id: "ABC123" },
        pushName: "Alex",
        message: { conversation: "Hey, can I get a fade tomorrow?" },
        messageTimestamp: 1717689097,
      },
    });
    expect(ev.kind).toBe("message");
    if (ev.kind === "message") {
      expect(ev.message.providerMessageId).toBe("ABC123");
      expect(ev.message.text).toContain("fade");
      expect(ev.message.fromMe).toBe(false);
    }
  });

  it("produces the same event id for duplicates", () => {
    const payload = {
      event: "MESSAGES_UPSERT",
      instance: "brazucas",
      data: {
        key: { remoteJid: "1@s.whatsapp.net", fromMe: false, id: "DUP1" },
        message: { conversation: "hi" },
        messageTimestamp: 1000,
      },
    };
    const a = normalizeWebhook(payload);
    const b = normalizeWebhook(payload);
    expect(a.kind).toBe("message");
    expect(b.kind).toBe("message");
    if (a.kind === "message" && b.kind === "message") {
      expect(a.message.eventId).toBe(b.message.eventId);
    }
  });
});
