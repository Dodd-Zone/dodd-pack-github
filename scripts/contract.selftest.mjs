#!/usr/bin/env node
// The pack's manifest against the core's pack host: it parses as dodd.pack/1, the gate reports the
// pack active inside host.core and holds it outside, every part of the three modules is declared,
// and the built jobs load the core and run in a disposable workspace. Needs dist/ built first
// (`node scripts/build.mjs build --core <core>`). DODD_CORE_ROOT names the core checkout.
//
//   DODD_CORE_ROOT=<core> node scripts/contract.selftest.mjs

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const PACK = fileURLToPath(new URL("..", import.meta.url));
const CORE = process.env.DODD_CORE_ROOT?.trim();
if (!CORE) throw new Error("Set DODD_CORE_ROOT to a Dodd core checkout.");
const fromCore = (rel) => import(pathToFileURL(path.join(CORE, "packages", "core-lib", "src", rel)).href);
const YAML = createRequire(path.join(PACK, "package.json"))("yaml");
const { parsePackManifest } = await fromCore("pack-host.mjs");
const { gatePacks } = await fromCore("pack-gate.mjs");
const { mapModuleParts } = await fromCore("pack-contributions.mjs");

let pass = 0;
let total = 0;
function check(name, cond, detail = "") {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${String(detail).slice(0, 400)})` : ""}`);
}

const manifestText = fs.readFileSync(path.join(PACK, "dodd.pack.yaml"), "utf8");
const parsed = parsePackManifest(manifestText);
check("dodd.pack.yaml is a valid dodd.pack/1 manifest", parsed.ok, JSON.stringify(parsed.errors));
const m = parsed.manifest ?? {};
const pkg = JSON.parse(fs.readFileSync(path.join(PACK, "package.json"), "utf8"));
check("id is github", m.id === "github", m.id);
check("manifest version equals package.json version", m.version === pkg.version, `${m.version} vs ${pkg.version}`);
check("uses pack API 1 and names no artifact", m.packApi === 1 && m.artifact === undefined);
check("runs on every platform", (m.platforms ?? []).length === 0, JSON.stringify(m.platforms));
check("requires no capabilities", m.requires?.capabilities?.length === 0);
check("package.json ships dodd.pack.yaml", pkg.files?.includes("dodd.pack.yaml"), JSON.stringify(pkg.files));
for (const c of m.contributions ?? []) check(`contribution ${c.id}: entry ${c.entry} exists`, fs.existsSync(path.join(PACK, c.entry)), "build dist/ first");
for (const c of m.contributions ?? []) for (const f of c.files ?? []) check(`contribution ${c.id}: listed file ${f} exists`, fs.existsSync(path.join(PACK, f)), "build dist/ first");
const types = (m.contributions ?? []).map((c) => `${c.type}:${c.id}`).sort().join(",");
check("declares the provider, the reviews page and both jobs", types === "job:task-pr-drift,job:upstream-watch,page:reviews,provider:github-provider", types);
const internals = YAML.parse(manifestText)["x-core-internals"];
for (const script of internals?.scripts ?? []) check(`core file ${script} exists`, fs.existsSync(path.join(CORE, script)));

const coreVersion = JSON.parse(fs.readFileSync(path.join(CORE, "package.json"), "utf8")).version;
const ws = fs.mkdtempSync(path.join(os.tmpdir(), "github-pack-contract-"));
try {
  const moduleRoot = path.join(PACK, "modules");
  const modules = fs.readdirSync(moduleRoot).filter((n) => fs.existsSync(path.join(moduleRoot, n, "dodd.module.yaml"))).sort();
  check("the pack has the three modules", modules.join(",") === "github,github-reviews,upstream-watch", modules.join(","));
  const packGate = (version) => gatePacks({ workspaceRoot: ws, coreRoot: CORE, coreVersion: version, modules: modules.map((name) => ({ name, root: moduleRoot })) });
  for (const [version, supported] of [
    ["0.53.0", false],
    ["0.59.99", false],
    ["0.60.0", true],
    ["0.60.99", true],
    ["0.61.0", true],
    ["0.61.99", true],
    ["0.62.0", true],
    ["0.62.99", true],
    ["0.63.0", true],
    ["0.63.99", true],
    ["0.64.0", true],
    ["0.64.99", true],
    ["0.65.0", true],
    ["0.65.99", true],
    ["0.66.0", true],
    ["0.66.99", true],
    ["0.67.0", false],
  ]) {
    const candidate = packGate(version).decisions?.[0]?.folder;
    const compatible = candidate?.state === "active" && !candidate.held;
    const incompatible = candidate?.state === "incompatible" && candidate.held
      && candidate.reasons.some(({ code }) => code === "core-out-of-range");
    check(`core ${version} ${supported ? "activates" : "holds"} the pack`, supported ? compatible : incompatible, JSON.stringify(candidate?.reasons));
  }

  const gate = packGate(coreVersion);
  const folder = gate.decisions?.[0]?.folder;
  check(`core ${coreVersion} gate reports the pack active`, folder?.kind === "contract" && folder.state === "active" && !folder.held, `${folder?.kind} ${folder?.state} ${JSON.stringify(folder?.reasons)} ${JSON.stringify(gate.errors)}`);
  check("the gate reports no errors", (gate.errors ?? []).length === 0, JSON.stringify(gate.errors));
  for (const c of m.contributions ?? []) check(`contribution ${c.id} is active`, folder?.contributions?.get(c.id)?.state === "active", JSON.stringify(folder?.contributions?.get(c.id)));

  // Every module: each declared part loads and nothing the host would run is undeclared.
  const expected = {
    github: { provider: true, jobs: "task-pr-drift", pages: "" },
    "github-reviews": { provider: false, jobs: "", pages: "reviews" },
    "upstream-watch": { provider: false, jobs: "upstream-watch", pages: "" },
  };
  for (const name of modules) {
    const moduleDir = path.join(moduleRoot, name);
    const manifestFile = path.join(moduleDir, "dodd.module.yaml");
    const manifest = YAML.parse(fs.readFileSync(manifestFile, "utf8"));
    const jobsDir = path.join(moduleDir, "jobs");
    const jobs = fs.existsSync(jobsDir) ? fs.readdirSync(jobsDir).filter((j) => fs.existsSync(path.join(jobsDir, j, "config.yaml"))).sort() : [];
    const mapping = mapModuleParts({ folder, moduleDir, manifestFile, manifest, jobs });
    check(`module ${name}: mapped by the contract`, mapping.mapped === true);
    check(`module ${name}: no undeclared parts`, mapping.problems.length === 0, mapping.problems.map((p) => p.message).join(" | "));
    const want = expected[name];
    check(`module ${name}: loads ${want.provider ? "its provider, " : ""}${want.jobs ? `job ${want.jobs}` : ""}${want.pages ? `page ${want.pages}` : ""}`,
      mapping.provider === want.provider && mapping.jobs.join(",") === want.jobs && mapping.pages.join(",") === want.pages, JSON.stringify(mapping));
  }
  // `inbound` and `attention` load with the github module and are not separate contributions.
  const github = YAML.parse(fs.readFileSync(path.join(moduleRoot, "github", "dodd.module.yaml"), "utf8"));
  check("the github module keeps its inbound source and attention row", github.contributes?.inbound?.[0]?.id === "github" && github.contributes?.attention?.[0]?.id === "reviews");

  // The built jobs, against this core, in a disposable workspace: the PR-drift job finds no tasks,
  // and the upstream watch reads a one-entry watchlist (status does not call GitHub).
  const workspace = path.join(ws, "workspace");
  fs.mkdirSync(path.join(workspace, "content"), { recursive: true });
  fs.mkdirSync(path.join(workspace, ".dodd"), { recursive: true });
  fs.writeFileSync(path.join(workspace, "dodd.config.yaml"), "moduleRoots: []\n");
  fs.writeFileSync(path.join(workspace, "watchlist.yaml"), "entries:\n  - id: sample\n    artifact: docs/sample.md\n    kind: doc\n    upstream:\n      - { repo: example/example, branch: main, paths: ['docs/**'] }\n");
  const env = { ...process.env, DODD_CORE_ROOT: CORE, DODD_WORKSPACE_ROOT: workspace, DODD_MODULE_CONFIG: JSON.stringify({ watchlist: "watchlist.yaml" }), DODD_NO_BROWSER: "1" };
  delete env.DODD_HOME;
  const run = (file, args = []) => spawnSync(process.execPath, [path.join(PACK, "dist", file), ...args], { cwd: workspace, env, encoding: "utf8", windowsHide: true, timeout: 60_000 });
  const drift = run("pr-drift-cli.mjs");
  check("task-pr-drift runs against this core", drift.status === 0 && /task-pr-drift: 0 open task/.test(drift.stdout), `${drift.status} ${drift.stderr}${drift.stdout}`);

  // A valid content directory ensures that accepting either retired name would run the job.
  const legacyWorkspace = path.join(ws, "legacy-only");
  fs.mkdirSync(path.join(legacyWorkspace, "content"), { recursive: true });
  const legacyEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(DODD|JARVIS)_/i.test(key)));
  const legacy = spawnSync(process.execPath, [path.join(PACK, "dist", "pr-drift-cli.mjs")], {
    cwd: legacyWorkspace, encoding: "utf8", windowsHide: true, timeout: 60_000,
    env: { ...legacyEnv, JARVIS_WORKSPACE_ROOT: legacyWorkspace, JARVIS_HOME: legacyWorkspace },
  });
  check("task-pr-drift rejects legacy-only workspace names with a clean diagnostic",
    !legacy.error && legacy.signal === null && legacy.status === 1 && legacy.stdout === ""
      && legacy.stderr.trim() === "task-pr-drift: no workspace (DODD_WORKSPACE_ROOT or DODD_HOME with a content/ folder)",
    `${legacy.status} ${legacy.error ?? legacy.stderr}${legacy.stdout}`);
  const remaining = fs.readdirSync(legacyWorkspace, { recursive: true });
  check("task-pr-drift leaves the legacy-only workspace untouched",
    remaining.length === 1 && remaining[0] === "content" && fs.statSync(path.join(legacyWorkspace, "content")).isDirectory(),
    JSON.stringify(remaining));

  const watch = run("upstream-watch.mjs", ["status"]);
  check("upstream-watch loads this core's files and reads its watchlist", watch.status === 0 && /sample/.test(watch.stdout), `${watch.status} ${watch.stderr}${watch.stdout}`);
} finally {
  fs.rmSync(ws, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
