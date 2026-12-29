// task-pr-drift: ask (in Review; in Needs you before Dodd 0.66.0) about open tasks whose pull request is merged
// or closed (pr-drift.ts). Run by the scheduler (modules/github/jobs/task-pr-drift,
// DODD_WORKSPACE_ROOT set), or by hand from the installed pack:
//
//   DODD_WORKSPACE_ROOT=<workspace> node dist/pr-drift-cli.mjs [--dry-run]
//
// Read-only on GitHub (gh pr view). Without gh it says so and exits 0.
// DODD_GH_BIN names a Node script to run instead of gh (the self-test's fake).

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ghEnvFor } from "@dodd/core-lib/gh-accounts";
import { withoutMcpBridgeCredentials } from "@dodd/core-lib/mcp-bridge-env";
import { stateDirOf } from "@dodd/core-lib/legacy-names";
import { openTaskStore } from "@dodd/tasks";
import { checkPrDrift, PR_DRIFT_JOB, type PrLookup } from "./pr-drift.ts";

const env = process.env;
const dryRun = process.argv.includes("--dry-run");
const root = (env.DODD_WORKSPACE_ROOT || env.DODD_HOME || "").trim();
if (!root || !existsSync(join(root, "content"))) {
  console.error(`${PR_DRIFT_JOB}: no workspace (DODD_WORKSPACE_ROOT or DODD_HOME with a content/ folder)`);
  process.exit(1);
}
const ws = resolve(root);
const contentDir = join(ws, "content");
const stateDir = stateDirOf(ws);
// Stay below the job's five-minute deadline, even with many inaccessible PRs.
const deadline = Date.now() + 4 * 60 * 1000;
const requestedTimeout = Number(env.DODD_PR_DRIFT_LOOKUP_TIMEOUT_MS);
const lookupTimeout = Number.isFinite(requestedTimeout) && requestedTimeout >= 1
  ? Math.min(10_000, Math.floor(requestedTimeout)) : 10_000;

// Windows looks for `gh` in the current folder first, so it starts in Node's own one there.
const calmDir = process.platform === "win32" ? dirname(process.execPath) : undefined;
/** The core's own lookup starts `gh` in the current folder. As there, no token from outside takes part. */
const tokenOf = (account: string): string => {
  const { GH_TOKEN: _, GITHUB_TOKEN: __, ...own } = withoutMcpBridgeCredentials(env);
  const fake = own.DODD_GH_BIN;
  const args = ["auth", "token", "--user", account];
  const r = spawnSync(fake ? process.execPath : "gh", fake ? [fake, ...args] : args, { cwd: calmDir, env: own, encoding: "utf8", windowsHide: true });
  return r.status === 0 ? String(r.stdout).trim() : "";
};

const lookup: PrLookup = (url) => {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return { ok: false, error: "PR lookup budget exhausted; retry on the next run" };
  const m = url.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/);
  if (!m) return { ok: false, error: "not a GitHub pull request URL" };
  // --repo lets DODD_GH_ACCOUNTS pick the account for the owner.
  const args = ["pr", "view", m[3], "--repo", `${m[1]}/${m[2]}`, "--json", "state,mergedAt,closedAt"];
  const ghEnv = ghEnvFor(args, env, tokenOf);
  const fake = ghEnv.DODD_GH_BIN;
  const options = { cwd: calmDir, encoding: "utf8" as const, env: ghEnv, windowsHide: true, timeout: Math.min(lookupTimeout, remaining), maxBuffer: 64 * 1024 };
  const r = fake
    ? spawnSync(process.execPath, [fake, ...args], options)
    : spawnSync("gh", args, options);
  if (r.error) return { ok: false, missing: (r.error as NodeJS.ErrnoException).code === "ENOENT", error: (r.error as NodeJS.ErrnoException).code === "ETIMEDOUT" ? "PR lookup timed out; retry on the next run" : r.error.message };
  if (r.status !== 0) return { ok: false, error: (r.stderr || r.stdout || `gh exited ${r.status}`).trim().split("\n")[0] };
  try {
    const pr = JSON.parse(r.stdout || "{}");
    if (!["OPEN", "MERGED", "CLOSED"].includes(pr.state)) return { ok: false, error: "gh returned no recognized PR state" };
    for (const field of ["mergedAt", "closedAt"]) {
      if (pr[field] != null && (typeof pr[field] !== "string" || !Number.isFinite(Date.parse(pr[field])))) return { ok: false, error: `gh returned an invalid ${field}` };
    }
    return { ok: true, pr };
  } catch {
    return { ok: false, error: "gh returned something that is not JSON" };
  }
};

const store = openTaskStore({ contentDir, stateDir });
const report = checkPrDrift(store, stateDir, lookup, { dryRun });
if (report.ghMissing) {
  console.log(`${PR_DRIFT_JOB}: gh is not installed or not on PATH, so no pull request was checked. Install the GitHub CLI and run gh auth login.`);
  process.exit(0);
}
const shown = new Set<string>();
for (const f of report.findings) {
  if (shown.has(f.task)) continue;
  shown.add(f.task);
  console.log(`${dryRun ? "would ask" : `asked ${f.decision}`}: ${f.question} (${f.url})`);
}
for (const e of report.errors) console.log(`could not check ${e.url} (${e.task}): ${e.error}`);
console.log(
  `${PR_DRIFT_JOB}: ${report.tasks} open task(s) with a PR, ${report.checked} PR(s) checked, ` +
    `${report.findings.length} merged or closed in ${shown.size} task reconciliation(s) ${dryRun ? "(dry run, nothing asked)" : "asked about"}, ` +
    `${report.alreadyAsked} asked before, ${report.errors.length} error(s).`,
);
// Partial failures must be visible too; successful questions are retained.
if (report.errors.length) process.exit(1);
