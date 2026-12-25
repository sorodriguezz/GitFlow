import { describe, expect, it } from "vitest";
import { ACCENTS, accentColors, contrast, parseAccent, type Accent } from "./accent";
import { DARK, LIGHT } from "./themes";

describe("the accent the user picks", () => {
  const picked: Accent[] = [...ACCENTS.map((one) => one.id), "#ffffff", "#000000", "#ffff00", "#808080", "#00ff00", "#1a1a80"];
  it.each(picked)("%s is legible on white and on black", (accent) => {
    for (const ground of [LIGHT, DARK]) {
      const { text, fill, onFill, soft, tab } = accentColors(accent, ground);
      expect(contrast(text, ground.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(text, soft)).toBeGreaterThanOrEqual(4.5);
      // What is selected is told from what is not, and is still read.
      for (const tint of [soft, tab]) {
        expect(contrast(tint, ground.surface)).toBeGreaterThanOrEqual(ground === DARK ? 1.6 : 1.18);
        expect(contrast(ground.text, tint)).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(onFill, fill)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(fill, ground.surface)).toBeGreaterThanOrEqual(1.55);
    }
  });

  it("is neutral until something it can read is stored", () => {
    expect([null, "", "red", "#12", "#2F6BFF"].map(parseAccent)).toEqual(["neutral", "neutral", "neutral", "neutral", "#2f6bff"]);
  });
});
