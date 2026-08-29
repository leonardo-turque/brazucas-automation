export function friendlyWhatsAppError(raw?: string | null): string | null {
  if (!raw) return null;
  const t = raw.toLowerCase();
  if (t.includes("econnrefused") || t.includes("enotfound") || t.includes("etimedout") || t.includes("fetch failed")) {
    return "WhatsApp service is temporarily unavailable. Try again in a moment.";
  }
  if (t.includes("401") || t.includes("unauthorized") || t.includes("apikey") || t.includes("forbidden")) {
    return "WhatsApp could not authenticate with the connection service. Ask whoever set up the shop software to check the server configuration.";
  }
  if (t.includes("qr") && (t.includes("expir") || t.includes("timeout"))) {
    return "The QR code expired. A new one will appear shortly — scan it from Linked devices.";
  }
  if (t.includes("already") && t.includes("connect")) {
    return "WhatsApp is already connected on this line.";
  }
  if (t.includes("license")) {
    return "The WhatsApp connection service needs to be activated. That happens on the server, not in this screen.";
  }
  return "WhatsApp could not complete that action. Try again in a moment.";
}

export function publicWhatsAppState(state?: string | null): "DISCONNECTED" | "CONNECTING" | "QR" | "CONNECTED" | "RECONNECT_REQUIRED" | "ERROR" {
  const s = (state ?? "DISCONNECTED").toUpperCase();
  if (s === "CONNECTED" || s === "OPEN") return "CONNECTED";
  if (s === "QR" || s === "QRCODE") return "QR";
  if (s === "CONNECTING" || s === "PAIRING") return "CONNECTING";
  if (s === "RECONNECTING" || s === "UNPAIRED" || s === "TIMEOUT") return "RECONNECT_REQUIRED";
  if (s === "ERROR" || s === "FAILED") return "ERROR";
  return "DISCONNECTED";
}
