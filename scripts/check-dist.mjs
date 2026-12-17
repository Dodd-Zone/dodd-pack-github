#!/usr/bin/env node
// The rule for dist/: it is tracked, every pull request that changes what it bundles commits the
// rebuild (git add -f dist), and a tag's tree must carry exactly what its sources build to,
// because installing a pack runs no build.
//
//   node scripts/check-dist.mjs --core <core checkout>              builds into a temporary folder
//                                                                    and checks the expected files
//   node scripts/check-dist.mjs --core <core checkout> --release    also requires dist/ to be
//                                                                    committed and byte-equal to the build
//
// Development trees ignore dist/ (it is in .gitignore), so the default mode only proves the
// build works and produces what dodd.pack.yaml and the modules name. CI runs --release on every
// pull request, branch and tag, against the release core (RELEASE_CORE in ci.yml): dist/ bundles
// core code, so a build against another core tag is not byte-equal by design.

import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("..", import.meta.url));
const { values } = parseArgs({ options: { core: { type: "string" }, release: { type: "boolean", default: false } } });
if (!values.core) throw new Error("Pass --core <path to a compatible Dodd core checkout with dependencies installed>.");

const EXPECTED = ["THIRD_PARTY_NOTICES.txt", "index.mjs", "install.mjs", "pr-drift-cli.mjs", "pr-drift.mjs", "provider.cjs", "refresh.mjs", "upstream-watch.mjs"];
let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "OK  " : "FAIL"} ${name}${!ok && detail ? `  (${String(detail).slice(0, 400)})` : ""}`);
};
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true }).trim();
const filesIn = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile()).map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/")).sort();

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-github-dist-"));
try {
  const built = path.join(temporary, "dist");
  execFileSync(process.execPath, [path.join(root, "scripts", "build.mjs"), "build", "--core", values.core, "--out", built], { cwd: root, stdio: "inherit" });
  const builtFiles = filesIn(built);
  check("the build produces the expected files", JSON.stringify(builtFiles) === JSON.stringify(EXPECTED), builtFiles.join(", "));

  // Everything the manifest and the modules name under dist/ is in the build.
  const named = new Set();
  const scan = (file) => { for (const m of fs.readFileSync(file, "utf8").matchAll(/dist\/([A-Za-z0-9._-]+)/g)) named.add(m[1]); };
  scan(path.join(root, "dodd.pack.yaml"));
  for (const dir of ["modules/github", "modules/github-reviews", "modules/upstream-watch"]) {
    for (const f of fs.readdirSync(path.join(root, dir), { recursive: true })) if (/\.ya?ml$/.test(String(f))) scan(path.join(root, dir, String(f)));
  }
  const missing = [...named].filter((n) => !builtFiles.includes(n));
  check("every dist/ file the manifest, modules and jobs name is built", missing.length === 0, missing.join(", "));

  if (values.release) {
    const tracked = git("ls-files", "dist").split("\n").filter(Boolean).map((f) => f.slice("dist/".length)).sort();
    check("dist/ is committed", tracked.length > 0, "release commits add dist/ with git add -f dist");
    check("the committed dist/ has exactly the built files", JSON.stringify(tracked) === JSON.stringify(builtFiles), `${tracked.join(", ")} vs ${builtFiles.join(", ")}`);
    check("dist/ has no uncommitted change", git("status", "--porcelain", "--", "dist") === "", git("status", "--porcelain", "--", "dist"));
    const differing = builtFiles.filter((f) => !fs.existsSync(path.join(root, "dist", f))
      || !fs.readFileSync(path.join(root, "dist", f)).equals(fs.readFileSync(path.join(built, f))));
    check("the committed dist/ is byte-equal to a fresh build", differing.length === 0, differing.join(", "));
    // Just the release-core job hands the producer a digest of the fresh build.
    if (!failures && process.env.PACK_DIST_OUTPUT) {
      const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
      const inventory = builtFiles.map((p) => [p, sha(fs.readFileSync(path.join(built, p)))]);
      fs.appendFileSync(process.env.PACK_DIST_OUTPUT, "dist=" + sha(JSON.stringify(inventory)) + "\n");
    }
  } else {
    console.log("Development mode: dist/ is not compared. Run with --release on a release commit.");
  }
} finally {
  fs.rmSync(temporary, { recursive: true, force: true });
}
console.log(failures === 0 ? "\ncheck-dist: ok" : `\ncheck-dist: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
