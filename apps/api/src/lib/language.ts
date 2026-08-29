import type { Locale } from "@brazucas/shared";

const PT_HINTS = [
  "olá",
  "ola",
  "oi",
  "bom dia",
  "boa tarde",
  "boa noite",
  "por favor",
  "obrigado",
  "obrigada",
  "valeu",
  "quero",
  "gostaria",
  "amanhã",
  "amanha",
  "hoje",
  "horário",
  "horario",
  "corte",
  "barba",
  "agendar",
  "marcar",
  "cancelar",
  "remarcar",
  "vocês",
  "voces",
  "você",
  "voce",
  "não",
  "nao",
  "sim",
  "tá",
  "ta",
  "beleza",
  "valeu",
  "tmj",
  "faz",
  "tem vaga",
  "tem horario",
  "tem horário",
  "quanto custa",
  "preço",
  "preco",
  "obrigad",
  "pode ser",
  "depois",
  "antes",
  "sexta",
  "sábado",
  "sabado",
  "domingo",
];

const EN_HINTS = [
  "hello",
  "hi",
  "hey",
  "please",
  "thanks",
  "thank you",
  "i'd like",
  "i would like",
  "can i",
  "could i",
  "appointment",
  "haircut",
  "fade",
  "beard",
  "tomorrow",
  "today",
  "schedule",
  "book",
  "cancel",
  "reschedule",
  "available",
  "availability",
  "how much",
  "price",
];

function score(text: string, hints: string[]): number {
  const t = text.toLowerCase();
  let s = 0;
  for (const h of hints) {
    if (t.includes(h)) s += h.length > 4 ? 2 : 1;
  }
  return s;
}

export function detectLanguage(text: string, fallback: Locale = "en"): Locale {
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  let pt = score(trimmed, PT_HINTS);
  let en = score(trimmed, EN_HINTS);
  if (/^\s*(oi|olá|ola|eai|e aí)\b/i.test(trimmed)) pt += 4;
  if (/^\s*(hey|hi|hello|yo)\b/i.test(trimmed)) en += 4;
  if (/[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(trimmed)) pt += 2;
  if (pt === 0 && en === 0) return fallback;
  if (pt > en) return "pt";
  if (en > pt) return "en";
  return fallback;
}

export function detectLanguageFromMessages(
  messages: Array<{ text?: string | null }>,
  fallback: Locale = "en",
): Locale {
  const blob = messages
    .map((m) => m.text ?? "")
    .filter(Boolean)
    .slice(-8)
    .join("\n");
  return detectLanguage(blob, fallback);
}
