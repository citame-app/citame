/** Rewrites `src/styles/themes.css` from the shared theme files. */
import { join } from "node:path";
import { themesCss } from "../src/lib/skin";

await Bun.write(join(import.meta.dir, "../src/styles/themes.css"), themesCss());
