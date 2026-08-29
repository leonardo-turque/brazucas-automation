import { describe, expect, it } from "vitest";
import { detectLanguage } from "./language.js";

describe("detectLanguage", () => {
  it("defaults English for empty", () => {
    expect(detectLanguage("", "en")).toBe("en");
  });

  it("detects English booking", () => {
    expect(detectLanguage("Hey, can I get a fade tomorrow?")).toBe("en");
  });

  it("detects Brazilian Portuguese", () => {
    expect(detectLanguage("Tem horário pra corte amanhã?")).toBe("pt");
  });

  it("detects mixed with Portuguese greeting as pt when PT signals dominate", () => {
    expect(detectLanguage("Oi, do you have availability today?")).toBe("pt");
  });
});
