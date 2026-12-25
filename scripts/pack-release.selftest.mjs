// Offline test of the release workflow and of the release-core freshness output.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import YAML from "yaml";

const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
const ci = YAML.parse(read(".github/workflows/ci.yml"));
const text = read(".github/workflows/pack-release.yml");
const { jobs } = YAML.parse(text);

// The core's release batch requires a green job for both named releases and the candidate, on each system and Node.
assert.equal(ci.on.workflow_call.inputs.candidate.required, true);
const { matrix } = ci.jobs.checks.strategy;
assert.deepEqual([matrix.os, matrix.node], [["ubuntu-latest", "windows-latest"], [24, 26]]);
assert.match(matrix["core-ref"], /inputs\.candidate && format\('\["v0\.60\.0", "v0\.61\.0", "\{0\}"\]', inputs\.candidate\)/);
assert.equal(ci.env.RELEASE_CORE, "v0.60.0");

// One reviewed candidate, one reviewed workflow commit, a rehearsal that can only read, and no secrets.
const { candidate } = jobs.test.with;
assert.match(candidate, /^[0-9a-f]{40}$/);
assert.equal(jobs.test.uses, "./.github/workflows/ci.yml");
for (const [job, file] of [[jobs.release, "release"], [jobs.rehearse, "build"]]) {
  assert.match(job.uses, new RegExp(`^Dodd-Zone/\\.github/\\.github/workflows/pack-${file}\\.yml@[0-9a-f]{40}$`));
  assert.equal(job.needs, "test");
  assert.deepEqual(job.with, { "core-sha": candidate, dist: "$" + "{{ needs.test.outputs.dist }}" });
}
assert.equal(jobs.release.uses.split("@")[1], jobs.rehearse.uses.split("@")[1]);
assert.deepEqual(jobs.rehearse.permissions, { contents: "read" });
assert.match(jobs.release.if, /github\.event_name == 'release'/);
assert(!text.includes("secrets"));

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
