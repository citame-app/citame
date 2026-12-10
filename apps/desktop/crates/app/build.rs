//! Embeds the shared theme catalogue (`packages/contracts/src/themes.catalogue.json`, written by
//! `bun run themes` from the theme files), so a new theme needs nothing on the desktop side.
use std::{env, fs, path::PathBuf};

fn main() {
    let catalogue = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap())
        .join("../../../../packages/contracts/src/themes.catalogue.json");
    println!("cargo:rerun-if-changed={}", catalogue.display());
    fs::write(
        PathBuf::from(env::var("OUT_DIR").unwrap()).join("themes.rs"),
        format!(
            "const THEME_CATALOGUE: &str = include_str!({:?});\n",
            catalogue
                .canonicalize()
                .expect("the shared theme catalogue")
        ),
    )
    .expect("write the theme catalogue");
}
