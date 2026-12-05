import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { appearanceSchema, DEFAULT_THEME_ID, THEMES, themeSchema } from "./themes";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** [foreground, background, minimum]: 4.5 for text, 3 for boundaries and focus rings (WCAG AA). */
const PAIRS = [
  ["fg", "bg", 4.5],
  ["fg", "surface", 4.5],
  ["fg", "surfaceSunken", 4.5],
  ["fgMuted", "bg", 4.5],
  ["fgMuted", "surface", 4.5],
  ["fgMuted", "surfaceSunken", 4.5],
  ["accentFg", "accent", 4.5],
  ["accentFg", "accentHover", 4.5],
  ["accentText", "bg", 4.5],
  ["accentText", "surface", 4.5],
  ["accentSoftFg", "accentSoft", 4.5],
  ["dangerFg", "dangerSoft", 4.5],
  ["successFg", "successSoft", 4.5],
  ["warningFg", "warningSoft", 4.5],
  ["dangerFg", "bg", 4.5],
  ["ring", "bg", 3],
  ["ring", "surface", 3],
  ["borderStrong", "bg", 3],
  ["borderStrong", "surface", 3],
  ["accent", "bg", 3],
  ["railFg", "rail", 4.5],
  ["railMuted", "rail", 4.5],
  ["railFg", "railActive", 4.5],
] as const;

describe("themes", () => {
  test("ships the default, two more light themes and two dark ones", () => {
    expect(THEMES[0]?.id).toBe(DEFAULT_THEME_ID);
    const [first, ...others] = THEMES;
    expect(first?.light && first.dark).toBeTruthy();
    expect(others.filter((t) => t.light && !t.dark)).toHaveLength(2);
    expect(others.filter((t) => t.dark && !t.light)).toHaveLength(2);
  });

  test("every theme file in the folder is registered, under its own name", () => {
    const files = readdirSync(join(import.meta.dir, "../themes"))
      .filter((file) => file.endsWith(".json"))
      .map((file) => file.slice(0, -5))
      .sort();
    expect(THEMES.map((t) => t.id).sort()).toEqual(files);
  });

  for (const theme of THEMES)
    for (const mode of ["light", "dark"] as const) {
      const palette = theme[mode];
      if (!palette) continue;
      test(`${theme.id} (${mode}) is readable`, () => {
        for (const [fg, bg, minimum] of PAIRS)
          expect(contrast(palette[fg], palette[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(
            minimum,
          );
      });
    }

  test("a theme needs at least one palette, and unknown keys are refused", () => {
    const [first] = THEMES;
    const { light: _l, dark: _d, ...bare } = first as (typeof THEMES)[number];
    expect(themeSchema.safeParse(bare).success).toBe(false);
    expect(themeSchema.safeParse({ ...first, colour: "red" }).success).toBe(false);
  });

  test("a saved choice must be a theme that exists", () => {
    expect(appearanceSchema.parse({ themeId: DEFAULT_THEME_ID }).themeId).toBe(DEFAULT_THEME_ID);
    expect(appearanceSchema.safeParse({ themeId: "nope" }).success).toBe(false);
  });
});
