import { describe, expect, it } from "vitest";
import { detectLanguage } from "../lib/language.js";
import { parseWhen } from "../lib/datetime.js";
import { DateTime } from "luxon";

const now = DateTime.fromISO("2026-08-28T12:00:00", { zone: "America/Los_Angeles" });

describe("conversation scenarios (deterministic NLU helpers)", () => {
  it("English fade tomorrow", () => {
    const text = "Hey, can I get a fade tomorrow?";
    expect(detectLanguage(text)).toBe("en");
    expect(parseWhen(text, now)?.start.toISODate()).toBe("2026-08-29");
  });

  it("Portuguese corte amanhã", () => {
    const text = "Tem horário pra corte amanhã?";
    expect(detectLanguage(text)).toBe("pt");
    expect(parseWhen(text, now)?.start.toISODate()).toBe("2026-08-29");
  });

  it("mixed greeting", () => {
    expect(detectLanguage("Oi, do you have availability today?")).toBe("pt");
  });

  it("ambiguous Friday at 4", () => {
    const r = parseWhen("Friday at 4", now)!;
    expect(r.start.weekday).toBe(5);
    expect(r.start.hour).toBe(16);
  });

  it("cancellation phrasing still parses the appointment day", () => {
    expect(parseWhen("I can't make it tomorrow", now)?.start.toISODate()).toBe("2026-08-29");
  });
});
