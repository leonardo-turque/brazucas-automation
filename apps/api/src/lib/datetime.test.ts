import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";
import { parseWhen } from "./datetime.js";

const noonFriday = DateTime.fromISO("2026-08-28T12:00:00", { zone: "America/Los_Angeles" });

describe("parseWhen", () => {
  it("resolves tomorrow in Los Angeles", () => {
    const r = parseWhen("tomorrow afternoon", noonFriday)!;
    expect(r.start.toISODate()).toBe("2026-08-29");
    expect(r.kind).toBe("window");
  });

  it("resolves Portuguese amanhã", () => {
    const r = parseWhen("Tem horário pra corte amanhã?", noonFriday)!;
    expect(r.start.toISODate()).toBe("2026-08-29");
  });

  it("resolves Friday at 4 as 4 PM", () => {
    const r = parseWhen("Friday at 4", noonFriday)!;
    expect(r.start.hour).toBe(16);
    expect(r.start.weekday).toBe(5);
  });

  it("resolves a lone 4 in context as 4 PM", () => {
    const r = parseWhen("4", noonFriday)!;
    expect(r.start.hour).toBe(16);
  });

  it("resolves in two hours", () => {
    const r = parseWhen("in two hours", noonFriday)!;
    expect(r.start.hour).toBe(14);
  });

  it("resolves hoje", () => {
    const r = parseWhen("hoje", noonFriday)!;
    expect(r.start.toISODate()).toBe("2026-08-28");
  });

  it("resolves next Friday from Friday as the following week", () => {
    const r = parseWhen("next Friday", noonFriday)!;
    expect(r.start.toISODate()).toBe("2026-09-04");
  });

  it("resolves 2:30 PM", () => {
    const r = parseWhen("Can I get 2:30 PM tomorrow", noonFriday)!;
    expect(r.start.toISODate()).toBe("2026-08-29");
    expect(r.start.hour).toBe(14);
    expect(r.start.minute).toBe(30);
  });
});
