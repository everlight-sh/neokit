// Bundles the standard browser client into client/built, so that building an
// application needs no JavaScript tools: bun tools/client.ts [--check]
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** The Bun that client/built was made with: another one bundles the same sources a little differently. */
export const BUN = "1.3.13";
const root = resolve(import.meta.dir, "..");
/** The files of one profile, bundled as cli/build.neo bundles an application's own client. */
export function bundle(profile: "release" | "dev", out: string) {
  const dev = profile === "dev";
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const done = spawnSync(process.execPath, ["build", "client/index.js", "--target=browser", "--format=esm", "--splitting", "--reject-unresolved",
    `--entry-naming=${dev ? "client.js" : "client-[hash].js"}`, "--chunk-naming=chunk-[hash].js", `--outdir=${out}`, dev ? "--sourcemap=linked" : "--minify"], { cwd: root, encoding: "utf8" });
  if (done.status !== 0) throw new Error(done.stderr);
}
const files = (folder: string) => Object.fromEntries(readdirSync(folder).sort().map(name => [name, readFileSync(join(folder, name), "utf8")]));
/** Whether client/built is what client/ bundles to now, by content. */
export function current(profile: "release" | "dev") {
  const fresh = mkdtempSync(join(tmpdir(), "neo-client-"));
  try {
    bundle(profile, fresh);
    // Source map paths depend on where the output is.
    const code = (all: Record<string, string>) => JSON.stringify(Object.entries(all).filter(([name]) => name.endsWith(".js")));
    return code(files(fresh)) === code(files(join(root, "client/built", profile)));
  } finally { rmSync(fresh, { recursive: true, force: true }); }
}
if (import.meta.main && Bun.version !== BUN) { console.error(`client/built is made with Bun ${BUN}; this is ${Bun.version}`); process.exit(1); }
if (import.meta.main) for (const profile of ["release", "dev"] as const) {
  if (!process.argv.includes("--check")) bundle(profile, join(root, "client/built", profile));
  else if (!current(profile)) { console.error(`client/built/${profile} is out of date: run bun tools/client.ts`); process.exit(1); }
}
