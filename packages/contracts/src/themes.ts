/**
 * The theme catalogue shared by the web and the desktop. To add a theme, copy a file in
 * `../themes`, give it a new id and list it here; then run `bun run themes` for the web CSS.
 * The desktop picks the folder up when it is built.
 */
import { z } from "zod";
import arena from "../themes/arena.json" with { type: "json" };
import carbon from "../themes/carbon.json" with { type: "json" };
import citame from "../themes/citame.json" with { type: "json" };
import medianoche from "../themes/medianoche.json" with { type: "json" };
import salvia from "../themes/salvia.json" with { type: "json" };

export const THEME_FONTS = ["nunito-sans", "lora", "inter", "playfair-display"] as const;
export type ThemeFont = (typeof THEME_FONTS)[number];

const color = z.string().regex(/^#[0-9a-f]{6}$/);
export const themePaletteSchema = z.strictObject({
  bg: color,
  surface: color,
  surfaceSunken: color,
  border: color,
  borderStrong: color,
  fg: color,
  fgMuted: color,
  accent: color,
  accentHover: color,
  accentFg: color,
  accentText: color,
  accentSoft: color,
  accentSoftFg: color,
  ring: color,
  dangerSoft: color,
  dangerFg: color,
  successSoft: color,
  successFg: color,
  warningSoft: color,
  warningFg: color,
  /** The dashboard's side rail, which may be darker than the page. */
  rail: color,
  railFg: color,
  railMuted: color,
  railActive: color,
});
export type ThemePalette = z.infer<typeof themePaletteSchema>;

const radius = z.number().int().min(0).max(32);
export const themeSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
    name: z.strictObject({ es: z.string().min(1), en: z.string().min(1) }),
    fonts: z.strictObject({
      display: z.enum(THEME_FONTS),
      text: z.enum(THEME_FONTS),
      /** Pixels at the browser's default text size. */
      baseSize: z.number().int().min(14).max(18),
      displayWeight: z.number().int().min(400).max(700),
    }),
    radius: z.strictObject({ sm: radius, md: radius, lg: radius, xl: radius }),
    light: themePaletteSchema.optional(),
    dark: themePaletteSchema.optional(),
  })
  .refine((theme) => theme.light || theme.dark, "A theme needs a light or a dark palette");
export type ThemeDefinition = z.infer<typeof themeSchema>;

export const DEFAULT_THEME_ID = "citame";

/** The default first, then light themes, then dark ones. */
export const THEMES: readonly ThemeDefinition[] = [citame, salvia, arena, medianoche, carbon].map(
  (theme) => themeSchema.parse(theme),
);

export const findTheme = (id: string | null | undefined): ThemeDefinition | undefined =>
  THEMES.find((theme) => theme.id === id);

/** What a signed-in person has chosen. */
export const appearanceSchema = z.strictObject({
  themeId: z.string().refine((id) => findTheme(id) !== undefined, "Unknown theme"),
});
export type Appearance = z.infer<typeof appearanceSchema>;
