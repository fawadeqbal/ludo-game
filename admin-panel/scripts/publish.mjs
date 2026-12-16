// Copies the static build (out/) to ../admin, which GitHub Pages serves at /admin/.
import { cpSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "..", "out");
const target = resolve(here, "..", "..", "admin");
const root = resolve(here, "..", "..");

if (!existsSync(join(out, "index.html"))) {
  console.error("No build found in admin-panel/out. Run `npm run build` first.");
  process.exit(1);
}
if (!target.endsWith(`${"/"}admin`)) throw new Error(`Refusing to replace ${target}`);
rmSync(target, { recursive: true, force: true });
cpSync(out, target, { recursive: true });
// GitHub Pages skips folders starting with "_" (Next's _next/) unless Jekyll is off.
writeFileSync(join(root, ".nojekyll"), "");
console.log(`Published the admin panel to ${target}`);
