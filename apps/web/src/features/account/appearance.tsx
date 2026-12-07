import { THEMES, type ThemeDefinition } from "@sob/contracts";
import { useMutation } from "@tanstack/react-query";
import { Radio } from "~/components/ui/checkbox";
import { useI18n } from "~/i18n/react";
import { api } from "~/lib/api/instance";
import { FONT_STACKS } from "~/lib/skin";

/** A miniature of the theme, painted with its own values whatever theme is active. */
function Sample({ theme }: { theme: ThemeDefinition }) {
  const palettes = [theme.light, theme.dark].filter((palette) => palette !== undefined);
  return (
    <span aria-hidden="true" className="flex w-full overflow-hidden border border-line">
      {palettes.map((palette) => (
        <span
          key={palette.bg}
          className="flex h-16 flex-1 items-center justify-between gap-2 px-3"
          style={{ background: palette.bg, color: palette.fg }}
        >
          <span style={{ fontFamily: FONT_STACKS[theme.fonts.display], fontSize: "1.5rem" }}>
            Aa
          </span>
          <span
            className="h-7 w-12"
            style={{ background: palette.accent, borderRadius: theme.radius.md }}
          />
        </span>
      ))}
    </span>
  );
}

export function ThemePicker({
  themeId,
  onChange,
}: {
  themeId: string;
  onChange: (themeId: string) => void;
}) {
  const { t, locale } = useI18n();
  const save = useMutation({
    mutationFn: (next: string) => api().saveAppearance({ themeId: next }),
    onSuccess: ({ themeId: saved }) => onChange(saved),
  });
  const shown = save.isPending ? save.variables : themeId;
  const language = locale === "en" ? "en" : "es";
  return (
    <fieldset className="space-y-3">
      <legend className="text-heading">{t("appearance.title")}</legend>
      <p className="text-sm text-muted">{t("appearance.lead")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {THEMES.map((theme) => (
          <label
            key={theme.id}
            className="flex cursor-pointer flex-col gap-2 rounded-lg border border-line bg-surface p-3 has-checked:border-accent has-checked:outline-2 has-checked:outline-accent has-focus-visible:outline-3 has-focus-visible:outline-ring"
          >
            <Sample theme={theme} />
            <span className="flex min-h-11 items-center gap-3 font-medium">
              <Radio
                name="theme"
                className="size-5 accent-[var(--accent)]"
                value={theme.id}
                checked={shown === theme.id}
                disabled={save.isPending}
                onChange={() => save.mutate(theme.id)}
              />
              {theme.name[language]}
            </span>
          </label>
        ))}
      </div>
      {save.isError && (
        <p role="alert" className="text-sm text-danger-fg">
          {t("appearance.failed")}
        </p>
      )}
    </fieldset>
  );
}
