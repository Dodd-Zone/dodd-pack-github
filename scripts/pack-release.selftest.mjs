// Offline test for the pilot caller and the release-core freshness output.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import YAML from "yaml";

const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const ci = YAML.parse(read(".github/workflows/ci.yml"));
const pilot = YAML.parse(read("docs/fixtures/pack-release.yml"));
assert.equal(ci.on.workflow_call.inputs.candidate.required, true);
const matrix = ci.jobs.checks.strategy.matrix;
// The two ends of host.core come from scripts/core-matrix.mjs. The core's release batch also
// requires v0.61.0 and the candidate.
assert.equal(matrix["core-ref"], "$" + "{{ fromJSON(needs.cores.outputs.list) }}");
const cores = ci.jobs.cores.steps.find((step) => step.id === "cores");
assert.match(cores.run, /core-matrix\.mjs v0\.61\.0 "\$EXTRA_CORE"/);
assert.match(cores.env.EXTRA_CORE, /inputs\.candidate \|\| inputs\.core-ref/);
assert.equal(ci.env.RELEASE_CORE, "v0.60.0");
assert.equal(pilot.jobs.test.uses, "./.github/workflows/ci.yml");
for (const job of [pilot.jobs.release, pilot.jobs.rehearse]) {
  assert.equal(job.needs, "test");
  assert.equal(job.with["core-sha"], pilot.jobs.test.with.candidate);
  assert.equal(job.with.dist, "$" + "{{ needs.test.outputs.dist }}");
  assert.equal(job.secrets, undefined);
}
assert.deepEqual(pilot.jobs.rehearse.permissions, { contents: "read" });
assert.match(pilot.jobs.rehearse.uses, /pack-build\.yml@WORKFLOW_COMMIT$/);
assert.match(pilot.jobs.release.uses, /pack-release\.yml@WORKFLOW_COMMIT$/);
assert.match(pilot.jobs.release.if, /github.event_name == 'release'/);

// The active caller is the fixture with both placeholders pinned to full SHAs,
// one workflow commit for both reusable workflows and one core candidate.
const active = read(".github/workflows/pack-release.yml");
const pins = active.match(/@([0-9a-f]{40})$/gm) ?? [];
assert.equal(pins.length, 2);
assert.equal(new Set(pins).size, 1, "both reusable workflows use the same reviewed commit");
const candidate = YAML.parse(active).jobs.test.with.candidate;
assert.match(candidate, /^[0-9a-f]{40}$/);
assert.equal(active, read("docs/fixtures/pack-release.yml")
  .replaceAll("WORKFLOW_COMMIT", pins[0].slice(1)).replaceAll("CORE_COMMIT", candidate));

const root = fs.mkdtempSync(path.join(os.tmpdir(), "bundle test "));
try {
  const output = path.join(root, "proof");
  const env = { ...process.env, PACK_DIST_OUTPUT: output, GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" };
  const opts = { cwd: root, env, windowsHide: true, encoding: "utf8" };
  const git = (...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture", ...args], opts);
  const write = (p, content) => fs.writeFileSync(path.join(root, p), content);
  for (const p of ["scripts", "dist", "modules/github", "modules/upstream-watch"]) {
    fs.mkdirSync(path.join(root, p), { recursive: true });
  }
  write("scripts/check-dist.mjs", read("scripts/check-dist.mjs"));
  write("dodd.pack.yaml", "entry: dist/provider.cjs\n");
  const files = ["THIRD_PARTY_NOTICES.txt", "index.mjs", "install.mjs", "pr-drift-cli.mjs",
    "pr-drift.mjs", "provider.cjs", "upstream-watch.mjs"];
  write("scripts/build.mjs", [
    "import fs from 'node:fs';",
    "const out = process.argv.at(-1);",
    "fs.mkdirSync(out);",
    "for (const f of " + JSON.stringify(files) + ") fs.writeFileSync(out + '/' + f, f);",
  ].join("\n"));
  for (const p of files) write("dist/" + p, p);
  git("init", "-q");
  const test = (valid) => {
    git("add", "dist");
    git("commit", "-qm", "fixture");
    const result = spawnSync(process.execPath, ["scripts/check-dist.mjs", "--core", ".", "--release"], opts);
    assert.equal(result.status, valid ? 0 : 1, result.stdout + result.stderr);
    assert.equal(fs.existsSync(output), valid);
    if (valid) {
      const hash = (b) => createHash("sha256").update(b).digest("hex");
      const digest = hash(JSON.stringify(files.map((f) => [f, hash(f)])));
      assert.equal(fs.readFileSync(output, "utf8"), "dist=" + digest + "\n");
      fs.unlinkSync(output);
    } else assert.match(result.stdout, /FAIL the committed dist\//);
  };
  test(true);
  write("dist/index.mjs", "stale");
  test(false);
  write("dist/index.mjs", "index.mjs");
  write("dist/obsolete.mjs", "obsolete");
  test(false);
  console.log("ok: candidate plus the releases, dry-run permissions, fresh proof, stale and obsolete committed files");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
