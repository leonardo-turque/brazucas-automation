import { DateTime } from "luxon";

export const DEFAULT_TZ = "America/Los_Angeles";

export function nowInZone(tz = DEFAULT_TZ): DateTime {
  return DateTime.now().setZone(tz);
}

export function utcToZone(date: Date, tz = DEFAULT_TZ): DateTime {
  return DateTime.fromJSDate(date, { zone: "utc" }).setZone(tz);
}

export function zoneToUtc(dt: DateTime): Date {
  return dt.toUTC().toJSDate();
}

export type ParsedWhen = {
  start: DateTime;
  end?: DateTime;
  kind: "instant" | "day" | "window" | "weekday" | "relative";
  confidence: "high" | "medium" | "low";
  label: string;
};

const WEEKDAYS: Record<string, number> = {
  monday: 1,
  mon: 1,
  segunda: 1,
  "segunda-feira": 1,
  seg: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  terca: 2,
  terça: 2,
  "terca-feira": 2,
  "terça-feira": 2,
  ter: 2,
  wednesday: 3,
  wed: 3,
  quarta: 3,
  "quarta-feira": 3,
  qua: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  quinta: 4,
  "quinta-feira": 4,
  qui: 4,
  friday: 5,
  fri: 5,
  sexta: 5,
  "sexta-feira": 5,
  sex: 5,
  saturday: 6,
  sat: 6,
  sabado: 6,
  sábado: 6,
  sab: 6,
  sunday: 7,
  sun: 7,
  domingo: 7,
  dom: 7,
};

function fold(input: string): string {
  return input
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .trim();
}

function parseClock(raw: string): { hour: number; minute: number } | null {
  const t = fold(raw).replace(/\s+/g, " ");
  const ampm = t.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/);
  if (ampm) {
    let hour = Number(ampm[1]);
    const minute = ampm[2] ? Number(ampm[2]) : 0;
    const mer = ampm[3].startsWith("p");
    if (hour === 12) hour = mer ? 12 : 0;
    else if (mer) hour += 12;
    if (hour > 23 || minute > 59) return null;
    return { hour, minute };
  }
  const hPt = t.match(/\b(\d{1,2})h(\d{2})?\b/);
  if (hPt) {
    const hour = Number(hPt[1]);
    const minute = hPt[2] ? Number(hPt[2]) : 0;
    if (hour > 23 || minute > 59) return null;
    return { hour, minute };
  }
  const colon = t.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (colon) return { hour: Number(colon[1]), minute: Number(colon[2]) };
  const at = t.match(/\b(?:at|às|as|@)\s+(\d{1,2})\b/);
  if (at) {
    let hour = Number(at[1]);
    if (hour > 23) return null;
    if (hour >= 1 && hour <= 7) hour += 12;
    return { hour, minute: 0 };
  }
  return null;
}

function nextWeekday(from: DateTime, isoWeekday: number, next = false): DateTime {
  let days = (isoWeekday - from.weekday + 7) % 7;
  if (days === 0) days = next ? 7 : 0;
  if (next && days === 0) days = 7;
  if (next && from.weekday === isoWeekday) days = 7;
  return from.startOf("day").plus({ days });
}

function applyWindow(day: DateTime, label: "morning" | "afternoon" | "evening" | "night"): ParsedWhen {
  const windows = {
    morning: { start: { hour: 10, minute: 0 }, end: { hour: 12, minute: 0 } },
    afternoon: { start: { hour: 12, minute: 0 }, end: { hour: 17, minute: 0 } },
    evening: { start: { hour: 17, minute: 0 }, end: { hour: 19, minute: 0 } },
    night: { start: { hour: 18, minute: 0 }, end: { hour: 19, minute: 0 } },
  } as const;
  const w = windows[label];
  return {
    start: day.set(w.start),
    end: day.set(w.end),
    kind: "window",
    confidence: "medium",
    label,
  };
}

/**
 * Resolves relative and absolute time phrases against America/Los_Angeles.
 * Does not invent business hours — callers still validate against the schedule.
 */
export function parseWhen(input: string, now = nowInZone(), tz = DEFAULT_TZ): ParsedWhen | null {
  const text = fold(input);
  if (!text) return null;
  const base = now.setZone(tz);

  const clock = parseClock(input);

  const WORD_NUM: Record<string, number> = {
    one: 1,
    a: 1,
    an: 1,
    two: 2,
    three: 3,
    four: 4,
    um: 1,
    uma: 1,
    dois: 2,
    duas: 2,
    tres: 3,
    quatro: 4,
  };
  const relHours = text.match(/\b(in|daqui a|em)\s+(\d+|one|two|three|a|an|um|uma|dois|duas|tres)\s+(hours?|horas?)\b/);
  if (relHours) {
    const n = WORD_NUM[relHours[2]] ?? Number(relHours[2]);
    const start = base.plus({ hours: n });
    return { start, kind: "relative", confidence: "high", label: `in ${n} hours` };
  }
  const relMins = text.match(/\b(in|daqui a|em)\s+(\d+|one|two|three|a|an|um|uma|dois|duas)\s+(minutes?|minutos?|mins?)\b/);
  if (relMins) {
    const n = WORD_NUM[relMins[2]] ?? Number(relMins[2]);
    const start = base.plus({ minutes: n });
    return { start, kind: "relative", confidence: "high", label: `in ${n} minutes` };
  }

  let day: DateTime = base.startOf("day");
  let dayFound = false;
  let nextFlag = /\bnext\b|\bproxima\b|\bproximo\b|\bcoming\b/.test(text);

  if (/\b(today|hoje)\b/.test(text)) {
    day = base.startOf("day");
    dayFound = true;
  } else if (/\b(tomorrow|amanha)\b/.test(text)) {
    day = base.startOf("day").plus({ days: 1 });
    dayFound = true;
  } else if (/\b(tonight|hoje a noite|essa noite|esta noite)\b/.test(text)) {
    return applyWindow(base.startOf("day"), "night");
  } else if (/\b(this weekend|esse fim de semana|neste fim de semana|fim de semana)\b/.test(text)) {
    const sat = nextWeekday(base, 6, false);
    const start = sat.weekday === base.weekday && base.weekday === 6 ? base.startOf("day") : sat;
    return {
      start: start.set({ hour: 10, minute: 0 }),
      end: start.plus({ days: start.weekday === 6 ? 0 : 0 }).set({ hour: 19, minute: 0 }),
      kind: "window",
      confidence: "medium",
      label: "weekend",
    };
  }

  for (const [name, iso] of Object.entries(WEEKDAYS)) {
    if (new RegExp(`\\b${name}\\b`).test(text)) {
      day = nextWeekday(base, iso, nextFlag);
      if (!nextFlag && iso === base.weekday && clock) {
        const candidate = day.set({ hour: clock.hour, minute: clock.minute });
        if (candidate < base) day = day.plus({ days: 7 });
      } else if (!nextFlag && iso === base.weekday && !clock) {
        // "Friday" on Friday — still today unless clearly past closing; keep today
        day = base.startOf("day");
      }
      dayFound = true;
      break;
    }
  }

  const isoDate = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (isoDate) {
    day = DateTime.fromISO(`${isoDate[1]}-${isoDate[2]}-${isoDate[3]}`, { zone: tz }).startOf("day");
    dayFound = true;
  }
  const usDate = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (usDate) {
    const year = usDate[3] ? Number(usDate[3].length === 2 ? `20${usDate[3]}` : usDate[3]) : base.year;
    const candidate = DateTime.fromObject(
      { year, month: Number(usDate[1]), day: Number(usDate[2]) },
      { zone: tz },
    );
    if (candidate.isValid) {
      day = candidate.startOf("day");
      dayFound = true;
    }
  }

  if (/\b(after work|depois do trabalho|depois do expediente)\b/.test(text)) {
    const d = dayFound ? day : base.startOf("day");
    return {
      start: d.set({ hour: 17, minute: 30 }),
      end: d.set({ hour: 19, minute: 0 }),
      kind: "window",
      confidence: "medium",
      label: "after work",
    };
  }

  if (clock) {
    let start = (dayFound ? day : base.startOf("day")).set({
      hour: clock.hour,
      minute: clock.minute,
      second: 0,
      millisecond: 0,
    });
    const meridianMissing =
      !/\b(a\.?m\.?|p\.?m\.?)\b/i.test(input) &&
      !/\d{1,2}h/.test(fold(input)) &&
      clock.hour <= 12 &&
      clock.hour !== 0;
    if (meridianMissing && clock.hour >= 1 && clock.hour <= 7) {
      start = start.plus({ hours: 12 });
    }
    if (!dayFound && start < base.minus({ minutes: 5 })) {
      start = start.plus({ days: 1 });
    }
    return { start, kind: "instant", confidence: "high", label: start.toFormat("ccc t") };
  }

  if (/\b(this afternoon|da tarde|a tarde|de tarde|afternoon)\b/.test(text)) {
    return applyWindow(dayFound ? day : base.startOf("day"), "afternoon");
  }
  if (/\b(this morning|de manha|da manha|manha|morning)\b/.test(text)) {
    return applyWindow(dayFound ? day : base.startOf("day"), "morning");
  }
  if (/\b(this evening|a noite|de noite|evening)\b/.test(text)) {
    return applyWindow(dayFound ? day : base.startOf("day"), "evening");
  }
  if (/\b(around|por volta|umas|about|por ai)\s+(\d{1,2})/.test(text)) {
    const n = Number(text.match(/\b(\d{1,2})\b/)?.[1] ?? "0");
    let hour = n;
    if (hour > 0 && hour <= 7) hour += 12;
    const start = (dayFound ? day : base.startOf("day")).set({ hour, minute: 0 });
    return {
      start: start.minus({ minutes: 30 }),
      end: start.plus({ minutes: 30 }),
      kind: "window",
      confidence: "medium",
      label: `around ${n}`,
    };
  }

  if (dayFound) {
    return {
      start: day.set({ hour: 10, minute: 0 }),
      end: day.set({ hour: 19, minute: 0 }),
      kind: "day",
      confidence: "medium",
      label: day.toFormat("ccc LLL d"),
    };
  }

  const loneNumber = text.match(/^\s*(\d{1,2})\s*$/);
  if (loneNumber) {
    let hour = Number(loneNumber[1]);
    if (hour >= 1 && hour <= 7) hour += 12;
    if (hour > 23) return null;
    let start = base.startOf("day").set({ hour, minute: 0 });
    if (start < base.minus({ minutes: 5 })) start = start.plus({ days: 1 });
    return { start, kind: "instant", confidence: "medium", label: start.toFormat("t") };
  }

  return null;
}

export function formatSlot(dt: DateTime, locale: "en" | "pt"): string {
  if (locale === "pt") {
    return dt.setLocale("pt-BR").toFormat("ccc d/LL, HH:mm");
  }
  return dt.setLocale("en-US").toFormat("ccc LLL d, h:mm a");
}

export function isoDateInZone(date: Date, tz = DEFAULT_TZ): string {
  return DateTime.fromJSDate(date, { zone: "utc" }).setZone(tz).toISODate() ?? "";
}
