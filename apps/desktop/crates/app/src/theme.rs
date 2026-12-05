//! The themes shared with the web (`packages/contracts/themes`). The active one is chosen on the
//! UI thread; views and native input read the same roles.
use gpui::{Pixels, Rgba, SharedString, px, rgb};
use serde_json::Value;
use std::{borrow::Cow, cell::Cell, sync::LazyLock};

include!(concat!(env!("OUT_DIR"), "/themes.rs"));

pub const DEFAULT_ID: &str = "citame";

pub struct Palette(Value);
impl Palette {
    fn color(&self, role: &str) -> Rgba {
        let hex = self.0[role].as_str().and_then(|v| v.strip_prefix('#'));
        rgb(hex
            .and_then(|v| u32::from_str_radix(v, 16).ok())
            .unwrap_or_else(|| panic!("theme colour {role}")))
    }
}

pub struct Theme {
    pub id: String,
    light: Option<Palette>,
    dark: Option<Palette>,
    display_font: &'static str,
    text_font: &'static str,
    base_size: f32,
    radius: [f32; 3],
}

fn family(id: &str) -> &'static str {
    match id {
        "inter" => "Inter",
        "lora" => "Lora",
        "playfair-display" => "Playfair Display",
        "nunito-sans" => "Nunito Sans",
        other => panic!("unknown theme font {other}"),
    }
}

fn parse(source: &str) -> Theme {
    let value: Value = serde_json::from_str(source).expect("a theme file is JSON");
    let text = |value: &Value| value.as_str().expect("a theme text").to_owned();
    let number = |value: &Value| value.as_f64().expect("a theme number") as f32;
    let palette = |mode: &str| value.get(mode).cloned().map(Palette);
    Theme {
        id: text(&value["id"]),
        light: palette("light"),
        dark: palette("dark"),
        display_font: family(&text(&value["fonts"]["display"])),
        text_font: family(&text(&value["fonts"]["text"])),
        base_size: number(&value["fonts"]["baseSize"]),
        radius: ["sm", "md", "lg"].map(|size| number(&value["radius"][size])),
    }
}

static THEMES: LazyLock<Vec<Theme>> =
    LazyLock::new(|| THEME_FILES.iter().map(|source| parse(source)).collect());

#[cfg(test)]
fn all() -> &'static [Theme] {
    &THEMES
}

fn index_of(id: &str) -> usize {
    let find = |id: &str| THEMES.iter().position(|theme| theme.id == id);
    find(id)
        .or_else(|| find(DEFAULT_ID))
        .expect("the default theme ships")
}

thread_local! {
    static ACTIVE: Cell<Option<usize>> = const { Cell::new(None) };
    static DARK: Cell<bool> = const { Cell::new(false) };
}

pub fn active() -> &'static Theme {
    &THEMES[ACTIVE.get().unwrap_or_else(|| index_of(DEFAULT_ID))]
}
/// An unknown id (a theme newer than this build) shows the default.
pub fn set_theme(id: &str) {
    ACTIVE.set(Some(index_of(id)));
}
/// Whether light or dark is the person's choice: only themes with both palettes allow it.
pub fn can_toggle() -> bool {
    active().light.is_some() && active().dark.is_some()
}
pub fn is_dark() -> bool {
    match (&active().light, &active().dark) {
        (Some(_), Some(_)) => DARK.get(),
        (None, _) => true,
        _ => false,
    }
}
pub fn set_dark(dark: bool) {
    DARK.set(dark);
}
fn palette() -> &'static Palette {
    let theme = active();
    let chosen = if is_dark() { &theme.dark } else { &theme.light };
    chosen.as_ref().expect("is_dark follows the palettes")
}

pub fn text_font() -> SharedString {
    active().text_font.into()
}
pub fn display_font() -> SharedString {
    active().display_font.into()
}
pub fn base_size() -> Pixels {
    px(active().base_size)
}
pub fn radius_sm() -> Pixels {
    px(active().radius[0])
}
pub fn radius_md() -> Pixels {
    px(active().radius[1])
}
pub fn radius_lg() -> Pixels {
    px(active().radius[2])
}

/// The font files the themes name, in regular and bold (Latin; SIL Open Font License).
pub fn fonts() -> Vec<Cow<'static, [u8]>> {
    macro_rules! font {
        ($name:literal) => {
            Cow::Borrowed(include_bytes!(concat!("../assets/fonts/", $name, ".ttf")).as_slice())
        };
    }
    vec![
        font!("nunito-sans-400"),
        font!("nunito-sans-700"),
        font!("lora-400"),
        font!("lora-700"),
        font!("inter-400"),
        font!("inter-700"),
        font!("playfair-display-400"),
        font!("playfair-display-700"),
    ]
}

pub fn bg() -> Rgba {
    palette().color("bg")
}
pub fn panel() -> Rgba {
    palette().color("surface")
}
pub fn line() -> Rgba {
    palette().color("border")
}
pub fn line_soft() -> Rgba {
    palette().color("surfaceSunken")
}
pub fn text() -> Rgba {
    palette().color("fg")
}
pub fn muted() -> Rgba {
    palette().color("fgMuted")
}
pub fn accent() -> Rgba {
    palette().color("accent")
}
pub fn service_color(configured: Option<&str>, name: &str) -> (Rgba, Rgba) {
    const FALLBACK: [u32; 8] = [
        0xb75376, 0xa7652a, 0x577832, 0x2a8174, 0x3e73a4, 0x8260a2, 0x995f52, 0x567d83,
    ];
    let color = configured
        .and_then(|color| color.strip_prefix('#'))
        .filter(|hex| hex.len() == 6)
        .and_then(|hex| u32::from_str_radix(hex, 16).ok())
        .unwrap_or_else(|| {
            let hash = name
                .trim()
                .to_lowercase()
                .bytes()
                .fold(2166136261_u32, |hash, byte| {
                    (hash ^ u32::from(byte)).wrapping_mul(16777619)
                });
            FALLBACK[hash as usize % FALLBACK.len()]
        });
    let edge = rgb(color);
    let surface = panel();
    let weight = if is_dark() { 0.22 } else { 0.18 };
    let blend = |base, tint| base * (1. - weight) + tint * weight;
    (
        Rgba {
            r: blend(surface.r, edge.r),
            g: blend(surface.g, edge.g),
            b: blend(surface.b, edge.b),
            a: 1.,
        },
        edge,
    )
}

pub fn accent_hover() -> Rgba {
    palette().color("accentHover")
}
pub fn accent_soft() -> Rgba {
    palette().color("accentSoft")
}
pub fn on_accent() -> Rgba {
    palette().color("accentFg")
}
pub fn pending_bg() -> Rgba {
    palette().color("warningSoft")
}
pub fn pending_fg() -> Rgba {
    palette().color("warningFg")
}
pub fn conflict_bg() -> Rgba {
    palette().color("dangerSoft")
}
pub fn conflict_fg() -> Rgba {
    palette().color("dangerFg")
}
pub fn online() -> Rgba {
    palette().color("successFg")
}
pub fn offline() -> Rgba {
    palette().color("fgMuted")
}
pub fn warn() -> Rgba {
    palette().color("warningFg")
}
pub fn backdrop() -> Rgba {
    gpui::rgba(if is_dark() { 0x00000099 } else { 0x2b222866 })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn luminance(c: Rgba) -> f64 {
        let linear = |v: f32| {
            let v = f64::from(v);
            if v <= 0.04045 {
                v / 12.92
            } else {
                ((v + 0.055) / 1.055).powf(2.4)
            }
        };
        0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
    }
    fn contrast(a: Rgba, b: Rgba) -> f64 {
        let (a, b) = (luminance(a), luminance(b));
        (a.max(b) + 0.05) / (a.min(b) + 0.05)
    }
    /// Runs a check in every theme and every mode it offers.
    fn everywhere(mut check: impl FnMut(&str)) {
        for theme in all() {
            for dark in [false, true] {
                set_theme(&theme.id);
                set_dark(dark);
                check(&format!("{} dark={}", theme.id, is_dark()));
            }
        }
        set_theme(DEFAULT_ID);
        set_dark(false);
    }

    #[test]
    fn service_cards_keep_the_catalog_edge_and_readable_background() {
        everywhere(|theme| {
            let (red, edge) = service_color(Some("#bf3060"), "Example");
            let (blue, _) = service_color(Some("#2061a0"), "Example");
            assert_eq!(edge, rgb(0xbf3060));
            assert_ne!(red, blue);
            assert_eq!(
                service_color(None, " Manicure "),
                service_color(None, "manicure")
            );
            assert!(contrast(text(), red) >= 4.5, "{theme}");
        });
    }

    #[test]
    fn every_theme_keeps_text_readable() {
        everywhere(|theme| {
            for (fg, bg) in [
                (text(), bg()),
                (text(), panel()),
                (muted(), panel()),
                (muted(), line_soft()),
                (on_accent(), accent()),
                (on_accent(), accent_hover()),
                (pending_fg(), pending_bg()),
                (conflict_fg(), conflict_bg()),
            ] {
                assert!(contrast(fg, bg) >= 4.5, "{theme}: {fg:?} on {bg:?}");
            }
        });
    }

    #[test]
    fn a_single_palette_theme_ignores_the_light_or_dark_switch() {
        set_theme("medianoche");
        set_dark(false);
        assert!(is_dark() && !can_toggle());
        set_theme("salvia");
        set_dark(true);
        assert!(!is_dark() && !can_toggle());
        set_theme("a-theme-from-the-future");
        assert_eq!(active().id, DEFAULT_ID);
        assert!(can_toggle() && is_dark());
        set_dark(false);
    }

    #[test]
    fn five_themes_ship_with_their_own_fonts_and_corners() {
        assert_eq!(all().len(), 5);
        set_theme("arena");
        assert_eq!(display_font().as_ref(), "Playfair Display");
        assert_eq!(radius_lg(), px(16.));
        set_theme(DEFAULT_ID);
        assert_eq!(radius_md(), px(6.));
    }

    #[test]
    fn a_regular_and_a_bold_file_ship_for_every_font_family() {
        // The test platform has no real text system; the screenshots cover the rendering.
        let files = fonts();
        assert_eq!(files.len(), 8);
        for file in files {
            assert!(matches!(&file[..4], [0, 1, 0, 0] | b"OTTO"));
        }
    }
}
