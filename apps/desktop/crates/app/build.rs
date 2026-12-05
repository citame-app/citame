//! Embeds every theme in the shared catalogue, so adding a file there is all the desktop needs.
use std::{env, fs, path::PathBuf};

fn main() {
    let folder = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap())
        .join("../../../../packages/contracts/themes");
    println!("cargo:rerun-if-changed={}", folder.display());
    let mut files: Vec<_> = fs::read_dir(&folder)
        .expect("the shared theme folder")
        .map(|entry| entry.expect("a theme file").path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "json"))
        .collect();
    files.sort();
    let list: String = files
        .iter()
        .map(|path| format!("    include_str!({:?}),\n", path.canonicalize().unwrap()))
        .collect();
    fs::write(
        PathBuf::from(env::var("OUT_DIR").unwrap()).join("themes.rs"),
        format!("const THEME_FILES: &[&str] = &[\n{list}];\n"),
    )
    .expect("write the theme list");
}
