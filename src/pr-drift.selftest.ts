// Self-test for the code-work task fields (repo, branch, worktree, pr, worker)
// and the PR drift check, against a throwaway workspace and a fake gh.
//
//   pnpm selftest --core <core-checkout>

import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  TaskValidationError,
  getDecision,
  listDecisions,
  openTaskStore,
  answerAndDeliver,
  askDecision,
} from "@dodd/tasks";
import * as core from "@dodd/tasks";
import { canonicalPrUrl, checkPrDrift, prUrlsOf, type PrLookup } from "./pr-drift.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
let pass = 0;
let total = 0;
function check(name: string, cond: boolean, detail = ""): void {
  total++;
  if (cond) pass++;
  console.log(`${cond ? "OK  " : "FAIL"} ${name}${detail && !cond ? `  (${detail.slice(0, 400)})` : ""}`);
}
function rejects(fn: () => unknown, field: string): boolean {
  try {
    fn();
    return false;
  } catch (e) {
    return e instanceof TaskValidationError && e.issues.some((i) => i.field.startsWith(field));
  }
}

const ws = mkdtempSync(join(tmpdir(), "dodd-prdrift-"));
try {
  const contentDir = join(ws, "content");
  const stateDir = join(ws, ".dodd");
  mkdirSync(join(contentDir, "tasks"), { recursive: true });
  mkdirSync(stateDir, { recursive: true });
  const store = openTaskStore({ contentDir, stateDir });

  // --- fields ---
  const t = store.create({
    title: "Ship the history tab",
    repo: "C:\\Users\\me\\Projects\\depsight",
    branch: "feat/history-tab",
    worktree: "C:/Users/me/Projects/.wt/depsight/history-tab",
    pr: "https://github.com/acme/depsight/pull/302",
    worker: { session: "0b5e8c1a-1111-4222-8333-944445555666", harness: "claude-code" },
  });
  const disk = readFileSync(join(contentDir, t.path), "utf8");
  check("the work fields are written to the frontmatter", /\nrepo: /.test(disk) && /\nbranch: feat\/history-tab\n/.test(disk) && /\nworktree: /.test(disk) && /\npr: https:\/\/github.com\/acme\/depsight\/pull\/302\n/.test(disk) && /\nworker:\n  session: 0b5e8c1a/.test(disk) && /harness: claude-code/.test(disk), disk);
  const back = store.get(t.id)!;
  check("and read back as fields, not extra", back.branch === "feat/history-tab" && back.worker?.harness === "claude-code" && !("worker" in back.extra) && !("pr" in back.extra), JSON.stringify(back));
  check("a bad pr is refused", rejects(() => store.create({ title: "x", pr: "github.com/acme/r/pull/1" }), "pr"));
  check("a relative worktree is refused", rejects(() => store.create({ title: "x", worktree: "wt/x" }), "worktree"));
  check("a branch with spaces or '..' is refused", rejects(() => store.create({ title: "x", branch: "my branch" }), "branch") && rejects(() => store.create({ title: "x", branch: "a..b" }), "branch"));
  check("an empty or unknown-key worker is refused", rejects(() => store.create({ title: "x", worker: {} }), "worker") && rejects(() => store.create({ title: "x", worker: { session: "s", model: "m" } }), "worker"));
  check("a worker harness must be an id", rejects(() => store.create({ title: "x", worker: { harness: "Claude Code" } }), "worker"));
  const cleared = store.update(t.id, { branch: null, worker: null, pr: null });
  check("null clears work fields", cleared.branch === undefined && cleared.pr === undefined && cleared.worker === undefined && !/\nworker:/.test(readFileSync(join(contentDir, t.path), "utf8")));

  // A task file from before these fields, and one with a hand-written odd worker.
  writeFileSync(join(contentDir, "tasks", "T-0900-old.md"), "---\nid: T-0900\ntitle: Old task\nstatus: todo\nowner: me\ncreated: 2026-01-01T00:00:00Z\nupdated: 2026-01-01T00:00:00Z\n---\n\nNotes.\n");
  writeFileSync(join(contentDir, "tasks", "T-0901-odd.md"), "---\nid: T-0901\ntitle: Odd worker\nstatus: todo\nworker: somebody\ncreated: 2026-01-01T00:00:00Z\nupdated: 2026-01-01T00:00:00Z\n---\n");
  const old = store.get("T-0900");
  check("a task without the new fields still loads", !!old && old.repo === undefined && old.pr === undefined && old.worker === undefined);
  const odd = store.update("T-0901", { priority: "p2" });
  check("a hand-written worker that does not fit is kept as written", odd.extra.worker === "somebody" && readFileSync(join(contentDir, odd.path), "utf8").includes("worker: somebody"));
  const fixed = store.update("T-0901", { worker: { harness: "codex" } });
  check("setting worker replaces the hand-written one", fixed.worker?.harness === "codex" && !("worker" in fixed.extra) && !readFileSync(join(contentDir, fixed.path), "utf8").includes("somebody"));

  // --- task_link_session with harness ---
  const sid = "1a2b3c4d-1111-4222-8333-944445555666";
  const l1 = store.linkSession("T-0900", sid);
  check("linking without harness leaves worker alone", l1.sessions?.includes(sid) === true && l1.worker === undefined);
  const l2 = store.linkSession("T-0900", sid, { harness: "claude-code" });
  check("linking with harness makes the session the worker, sessions kept once", l2.worker?.session === sid && l2.worker?.harness === "claude-code" && l2.sessions?.length === 1);
  check("linking the same worker again changes nothing", store.linkSession("T-0900", sid, { harness: "claude-code" }).updated === l2.updated);
  check("a bad harness is refused", rejects(() => store.linkSession("T-0900", sid, { harness: "Not An Id" }), "worker"));

  // --- PR URLs ---
  check("canonical PR URL drops /files, query and fragment", canonicalPrUrl("https://github.com/acme/depsight/pull/302/files?x=1#c") === "https://github.com/acme/depsight/pull/302" && canonicalPrUrl("[[a-mission]]") === null);
  const userinfoUrl = "https://me" + "@" + "github.com/a/b/pull/1";
  check("canonical PR URL refuses partial numbers, userinfo, hostile hosts and arbitrary suffixes", ["https://github.com/a/b/pull/12oops", "https://github.com/a/b/pull/0", userinfoUrl, "https://github.com.evil/a/b/pull/1", "https://github.com/a/b/pull/1/anything", "https://github.com:444/a/b/pull/1"].every((u) => canonicalPrUrl(u) === null));
  check("canonical PR URL normalizes owner and repo case", canonicalPrUrl("https://GITHUB.COM/Acme/Repo/pull/2/") === "https://github.com/acme/repo/pull/2");
  check("PRs of a task: pr first, then links, no duplicates", JSON.stringify(prUrlsOf({ pr: "https://github.com/a/b/pull/1", links: ["[[m]]", "https://github.com/a/b/pull/1/files", "https://github.com/a/c/pull/2", "https://jira.example/browse/X-1"] })) === JSON.stringify(["https://github.com/a/b/pull/1", "https://github.com/a/c/pull/2"]));

  // --- drift check with a stubbed lookup ---
  const merged = store.create({ title: "Merged work", status: "doing", pr: "https://github.com/acme/depsight/pull/302" });
  const closedPr = store.create({ title: "Abandoned PR", links: ["https://github.com/acme/k8s/pull/2819"] });
  const openPr = store.create({ title: "Still in review", pr: "https://github.com/acme/r/pull/9" });
  const finished = store.create({ title: "Already done", status: "done", pr: "https://github.com/acme/r/pull/10" });
  const nonGithub = store.create({ title: "GitLab PR", pr: "https://gitlab.example/x/-/merge_requests/3" });
  void finished;
  void nonGithub;
  const states: Record<string, { state: string; mergedAt?: string | null; closedAt?: string | null }> = {
    "https://github.com/acme/depsight/pull/302": { state: "MERGED", mergedAt: "2026-11-05T11:21:00Z", closedAt: "2026-11-05T11:21:00Z" },
    "https://github.com/acme/k8s/pull/2819": { state: "CLOSED", mergedAt: null, closedAt: "2026-11-04T13:58:00Z" },
    "https://github.com/acme/r/pull/9": { state: "OPEN" },
  };
  const calls: string[] = [];
  const lookup: PrLookup = (url) => {
    calls.push(url);
    return states[url] ? { ok: true, pr: states[url] } : { ok: false, error: "not found" };
  };
  const dry = checkPrDrift(store, stateDir, lookup, { dryRun: true });
  check("a dry run reports without asking", dry.findings.length === 2 && listDecisions(stateDir).length === 0, JSON.stringify(dry));
  const r1 = checkPrDrift(store, stateDir, lookup);
  const qs = listDecisions(stateDir, { open: true });
  const qMerged = qs.find((q) => q.asked_by.ref === merged.id);
  const qClosed = qs.find((q) => q.asked_by.ref === closedPr.id);
  check("a merged PR asks about remaining acceptance with its date", qMerged?.question === `${merged.id}: PR merged on 2026-11-05; what acceptance work remains?`, JSON.stringify(qs));
  check("a closed PR asks about acceptance without implying a merge", qClosed?.question === `${closedPr.id}: PR closed without merging on 2026-11-04; what acceptance work remains?`);
  check("open PRs, closed tasks and non-GitHub PRs raise nothing", qs.length === 2 && !qs.some((q) => q.asked_by.ref === openPr.id) && !calls.includes("https://github.com/acme/r/pull/10"));
  check("the check never changes a task's status", store.get(merged.id)!.status === "doing" && store.get(closedPr.id)!.status === "todo");
  check("the report counts what it did", r1.tasks === 3 && r1.checked === 3 && r1.findings.length === 2 && r1.errors.length === 0, JSON.stringify(r1));
  calls.length = 0;
  const r2 = checkPrDrift(store, stateDir, lookup);
  check("a second run checks current states without repeating questions", r2.findings.length === 0 && r2.alreadyAsked === 2 && listDecisions(stateDir).length === 2 && calls.length === 3, JSON.stringify({ r2, calls }));
  answerAndDeliver(store, stateDir, qMerged!.id, "Keep open; acceptance work remains");
  const r3 = checkPrDrift(store, stateDir, lookup);
  check("an answered question is not asked again", r3.findings.length === 0 && listDecisions(stateDir).length === 2);
  check("the answer lands in the task's notes, status unchanged", store.get(merged.id)!.body.includes("Keep open; acceptance work remains") && store.get(merged.id)!.status === "doing" && !!getDecision(stateDir, qMerged!.id)?.delivered_at);
  // Core 0.51 numbered answers (the Needs you buttons): the answer arrives as one
  // task comment, the notes stay as they were, and the check does not ask again.
  // Older cores lack these exports; the legacy path above still covers them.
  const numbered = core as unknown as Record<string, ((...args: never[]) => unknown) | undefined>;
  if (numbered.claimAnswer && numbered.deliverTaskAnswer && numbered.taskResolver && numbered.answerPreconditionOf && numbered.listComments) {
    const api = core as unknown as {
      claimAnswer: (s: string, id: string, input: unknown, opts: unknown) => unknown;
      deliverTaskAnswer: (ctx: { stateDir: string; contentDir: string }, id: string) => { status: string };
      taskResolver: (store: unknown) => unknown;
      answerPreconditionOf: (q: unknown) => string;
      listComments: (contentDir: string, taskId: string) => { decision?: { id: string } }[];
    };
    const notes = store.get(closedPr.id)!.body;
    api.claimAnswer(stateDir, qClosed!.id, { expected: api.answerPreconditionOf(getDecision(stateDir, qClosed!.id)), requestId: "pr-drift-claim-1", choice: "Close the task" }, { resolveTask: api.taskResolver(store) });
    const delivery = api.deliverTaskAnswer({ stateDir, contentDir }, qClosed!.id);
    const r4 = checkPrDrift(store, stateDir, lookup);
    check("a numbered answer arrives once as a task comment and is not asked again",
      delivery.status === "written" && api.listComments(contentDir, closedPr.id).filter((c) => c.decision?.id === qClosed!.id).length === 1 &&
      store.get(closedPr.id)!.body === notes && store.get(closedPr.id)!.status === "todo" && r4.findings.length === 0 && !!getDecision(stateDir, qClosed!.id)?.delivered_at &&
      listDecisions(stateDir).length === 2 && listDecisions(stateDir, { open: true }).length === 0,
      JSON.stringify({ delivery, r4 }));
  } else {
    console.log("SKIP numbered answers: this core predates them");
  }
  const missing = checkPrDrift(store, stateDir, () => ({ ok: false, missing: true, error: "spawn gh ENOENT" }));
  check("without gh the check stops and says so", missing.ghMissing && missing.findings.length === 0);

  // --- the CLI end to end, with a fake gh ---
  const ws2 = mkdtempSync(join(tmpdir(), "dodd-prdrift-cli-"));
  try {
    mkdirSync(join(ws2, "content", "tasks"), { recursive: true });
    mkdirSync(join(ws2, ".dodd"), { recursive: true });
    const s2 = openTaskStore({ contentDir: join(ws2, "content"), stateDir: join(ws2, ".dodd") });
    const task = s2.create({ title: "CLI task", status: "doing", pr: "https://github.com/acme/depsight/pull/302" });
    const fake = join(ws2, "gh.mjs");
    writeFileSync(fake, 'const a = process.argv.slice(2);\nif (a[0] === "pr" && a[1] === "view" && a[2] === "302" && a.includes("acme/depsight")) console.log(JSON.stringify({ state: "MERGED", mergedAt: "2026-11-05T11:21:00Z", closedAt: "2026-11-05T11:21:00Z" }));\nelse { console.error("unexpected " + a.join(" ")); process.exit(1); }\n');
    const run = (extra: Record<string, string>, args: string[] = []) => {
      // Windows names it Path: drop every spelling before an override.
      const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !("PATH" in extra && k.toUpperCase() === "PATH")));
      return spawnSync(process.execPath, [join(HERE, "pr-drift-cli.mjs"), ...args], {
        cwd: join(HERE, ".."),
        encoding: "utf8",
        env: { ...base, DODD_HOME: "", DODD_GH_ACCOUNTS: "", DODD_WORKSPACE_ROOT: ws2, ...extra },
      });
    };
    const dryRun = run({ DODD_GH_BIN: fake }, ["--dry-run"]);
    check("CLI --dry-run names the reconciliation and asks nothing", dryRun.status === 0 && dryRun.stdout.includes(`would ask: ${task.id}: PR merged on 2026-11-05; what acceptance work remains?`) && listDecisions(join(ws2, ".dodd")).length === 0, dryRun.stdout + dryRun.stderr);
    const real = run({ DODD_GH_BIN: fake });
    check("CLI asks once through the fake gh", real.status === 0 && listDecisions(join(ws2, ".dodd")).length === 1 && /1 merged or closed in 1 task reconciliation/.test(real.stdout), real.stdout + real.stderr);
    const again = run({ DODD_GH_BIN: fake });
    check("CLI second run: asked before, nothing new", again.status === 0 && /1 asked before/.test(again.stdout) && listDecisions(join(ws2, ".dodd")).length === 1, again.stdout + again.stderr);
    s2.create({ title: "Another", pr: "https://github.com/acme/other/pull/1" });
    const noGh = run({ DODD_GH_BIN: "", PATH: join(ws2, "empty-path") });
    check("CLI without gh says so and exits 0", noGh.status === 0 && /gh is not installed/.test(noGh.stdout), `${noGh.status} ${noGh.stdout} ${noGh.stderr}`);
    const failing = run({ DODD_GH_BIN: fake });
    check("CLI: partial failure is reported even when another PR lookup succeeds", failing.status === 1 && /could not check https:\/\/github.com\/acme\/other\/pull\/1/.test(failing.stdout) && /1 PR\(s\) checked/.test(failing.stdout), failing.stdout + failing.stderr);
    const hanging = join(ws2, "hanging.mjs");
    writeFileSync(hanging, 'setTimeout(() => {}, 60000);\n');
    const timeout = run({ DODD_GH_BIN: hanging, DODD_PR_DRIFT_LOOKUP_TIMEOUT_MS: "200" });
    check("CLI timeout is a visible lookup failure, not missing gh", timeout.status === 1 && /lookup timed out/.test(timeout.stdout) && !/gh is not installed/.test(timeout.stdout), timeout.stdout + timeout.stderr);
  } finally {
    rmSync(ws2, { recursive: true, force: true });
  }

  // --- grouped acceptance, state transitions, legacy acknowledgement and snooze ---
  const ws3 = mkdtempSync(join(tmpdir(), "dodd-prdrift-states-"));
  try {
    const state3 = join(ws3, ".dodd");
    mkdirSync(join(ws3, "content", "tasks"), { recursive: true });
    const s3 = openTaskStore({ contentDir: join(ws3, "content"), stateDir: state3 });
    const a = "https://github.com/acme/r/pull/1";
    const b = "https://github.com/acme/r/pull/2";
    const c = "https://github.com/acme/r/pull/3";
    const grouped = s3.create({ title: "Code done, manual validation remains", status: "waiting", waiting_on: "Hosted release acceptance", pr: a, links: [b, c] });
    const shared = s3.create({ title: "Separate acceptance for the same code", pr: a });
    const current: Record<string, { state: string; mergedAt?: string; closedAt?: string }> = {
      [a]: { state: "MERGED", mergedAt: "2026-11-05T10:00:00Z" },
      [b]: { state: "CLOSED", closedAt: "2026-11-05T11:00:00Z" },
      [c]: { state: "OPEN" },
    };
    let reads = 0;
    const get: PrLookup = (url) => { reads++; return { ok: true, pr: current[url] }; };
    const first = checkPrDrift(s3, state3, get);
    const groupQuestion = listDecisions(state3).find((q) => q.asked_by.ref === grouped.id)!;
    check("one grouped question includes merged, unmerged-closed and open PR context", listDecisions(state3).length === 2 && first.findings.filter((f) => f.task === grouped.id).length === 2 && new Set(first.findings.filter((f) => f.task === grouped.id).map((f) => f.decision)).size === 1 && groupQuestion.context!.includes("Hosted release acceptance") && groupQuestion.context!.includes(`${c}: open`) && groupQuestion.context!.includes("closed without merging"));
    check("shared PRs are looked up once, task acceptance stays separate", reads === 3 && first.checked === 3 && first.tasks === 2 && s3.get(grouped.id)!.status === "waiting" && s3.get(shared.id)!.status === "todo");
    answerAndDeliver(s3, state3, groupQuestion.id, "Snooze for 7 days");
    check("snooze suppresses the same observed states for seven days", checkPrDrift(s3, state3, get, { now: new Date(Date.now() + 6 * 86400000) }).findings.length === 0);
    const afterSnooze = checkPrDrift(s3, state3, get, { now: new Date(Date.now() + 8 * 86400000) });
    check("expired snooze offers one task question again without changing status", afterSnooze.findings.length === 2 && new Set(afterSnooze.findings.map((f) => f.decision)).size === 1 && s3.get(grouped.id)!.status === "waiting");
    const afterQuestion = listDecisions(state3).find((q) => q.id === afterSnooze.findings[0].decision)!;
    answerAndDeliver(s3, state3, afterQuestion.id, "Keep open; acceptance work remains");
    current[b] = { state: "OPEN" };
    const reopened = checkPrDrift(s3, state3, get);
    check("reopening does not imply task completion", reopened.findings.every((f) => f.state === "merged") && s3.get(grouped.id)!.status === "waiting");
    current[b] = { state: "MERGED", mergedAt: "2026-11-05T12:00:00Z" };
    const mergedAgain = checkPrDrift(s3, state3, get);
    check("a previously closed PR prompts again after reopening and merging", mergedAgain.findings.some((f) => f.url === b && f.state === "merged") && mergedAgain.findings.every((f) => f.task === grouped.id));
    check("unchanged new snapshot is not repeatedly asked", checkPrDrift(s3, state3, get).findings.length === 0);

    const legacyUrl = "https://github.com/acme/r/pull/99";
    const legacyTask = s3.create({ title: "Legacy acknowledgement", pr: legacyUrl });
    current[legacyUrl] = { state: "CLOSED", closedAt: "2026-11-04T09:00:00Z" };
    askDecision(state3, { question: `${legacyTask.id}: PR closed without merging on 2026-11-04, mark done?`, options: ["Yes, I'll mark it done", "No, keep it open"], asked_by: { kind: "task", ref: legacyTask.id }, context: `pr: ${legacyUrl}` });
    check("old single-PR questions acknowledge their original state", checkPrDrift(s3, state3, get).findings.length === 0);
    current[legacyUrl] = { state: "MERGED", mergedAt: "2026-11-06T10:00:00Z" };
    check("old questions do not permanently suppress later terminal transitions", checkPrDrift(s3, state3, get).findings.some((f) => f.task === legacyTask.id));
    const large = s3.create({ title: "Many linked changes", pr: a, links: Array.from({ length: 40 }, (_, i) => `https://github.com/acme/r/pull/${1000 + i}`) });
    for (const url of prUrlsOf(large)) current[url] ??= { state: "MERGED", mergedAt: "2026-11-07T10:00:00Z" };
    checkPrDrift(s3, state3, get);
    const largeQuestion = listDecisions(state3).find((q) => q.asked_by.ref === large.id)!;
    check("large PR groups preserve the marker within the decision context limit", largeQuestion.context!.length <= 2000 && largeQuestion.context!.includes("pr-drift-state:") && largeQuestion.context!.includes("See task for all"));
  } finally {
    rmSync(ws3, { recursive: true, force: true });
  }
} finally {
  rmSync(ws, { recursive: true, force: true });
}

console.log(`\n${pass}/${total} pr-drift checks passed`);
process.exit(pass === total ? 0 : 1);
