import { loadConfig } from "../config.js";
import { EvolutionCompatibleProvider } from "./evolution.js";
import { MockWhatsAppProvider } from "./mock.js";
import type { WhatsAppProvider } from "./types.js";

let cached: WhatsAppProvider | null = null;

export function getWhatsAppProvider(): WhatsAppProvider {
  if (cached) return cached;
  const cfg = loadConfig();
  if (cfg.WHATSAPP_PROVIDER === "mock") cached = new MockWhatsAppProvider();
  else cached = new EvolutionCompatibleProvider(cfg.WHATSAPP_PROVIDER);
  return cached;
}

export function resetWhatsAppProvider() {
  cached = null;
}
