// PR completion is evidence to reconcile a task, not proof that its acceptance
// criteria are met. Questions acknowledge the observed terminal states and never
// change task status. Their answers use the normal task-note delivery path.
import { createHash } from "node:crypto";
import { listDecisions, askDecision, isOpen, type Decision, type Task, type TaskStore } from "@dodd/tasks";

export const PR_DRIFT_JOB = "task-pr-drift";
export const PR_DRIFT_SNOOZE = "Snooze for 7 days";
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

/** Accept only GitHub PR URLs; drop a view suffix, query and fragment. */
export function canonicalPrUrl(text: string): string | null {
  try {
    const u = new URL(text.trim());
    if (!["http:", "https:"].includes(u.protocol) || u.hostname.toLowerCase() !== "github.com" || u.port || u.username || u.password) return null;
    const m = u.pathname.match(/^\/([a-z0-9][a-z0-9-]*)\/([a-z0-9_.-]+)\/pull\/([1-9]\d*)(?:\/(?:files|commits|checks))?\/?$/i);
    return m ? `https://github.com/${m[1].toLowerCase()}/${m[2].toLowerCase()}/pull/${m[3]}` : null;
  } catch {
    return null;
  }
}

/** pr first, then links. Body text and non-GitHub links are not task PR fields. */
export function prUrlsOf(t: Pick<Task, "pr" | "links">): string[] {
  return [...new Set([t.pr, ...(t.links ?? [])].map((s) => s ? canonicalPrUrl(s) : null).filter((s): s is string => !!s))];
}

export interface PrState {
  state: string;
  mergedAt?: string | null;
  closedAt?: string | null;
}
export type PrLookup = (url: string) => { ok: true; pr: PrState } | { ok: false; missing?: boolean; error: string };

export interface PrDriftFinding {
  task: string;
  url: string;
  state: "merged" | "closed";
  date: string;
  question?: string;
  /** One grouped question per task; findings for its PRs share this id. */
  decision?: string;
}
export interface PrDriftReport {
  tasks: number;
  /** Distinct PR URLs successfully looked up, including acknowledged states. */
  checked: number;
  /** Terminal task/PR states already acknowledged or currently snoozed. */
  alreadyAsked: number;
  findings: PrDriftFinding[];
  errors: { task: string; url: string; error: string }[];
  ghMissing: boolean;
}

interface Terminal {
  url: string;
  state: "merged" | "closed";
  at: string;
}
const stateMarker = "pr-drift-state: ";
const fingerprint = (states: Terminal[]) => createHash("sha256").update(JSON.stringify([...states].sort((a, b) => a.url.localeCompare(b.url)))).digest("hex");

/** Legacy single-PR questions acknowledge only the state/date they described. */
function legacyAcknowledges(d: Decision, s: Terminal): boolean {
  if (d.context?.includes(stateMarker)) return false;
  const urls = (d.context ?? "").split("\n").filter((l) => l.startsWith("pr: ")).map((l) => canonicalPrUrl(l.slice(4)));
  const wording = s.state === "merged" ? "PR merged on " : "PR closed without merging on ";
  const date = s.at.slice(0, 10) || "an unknown date";
  return urls.includes(s.url) && d.question.includes(`${wording}${date}, mark done?`);
}

/** Retained public helper, with reconciliation wording instead of completion. */
export function questionFor(taskId: string, state: "merged" | "closed", date: string): string {
  return `${taskId}: PR ${state === "merged" ? "merged" : "closed without merging"} on ${date}; what acceptance work remains?`;
}

/** Check all open tasks, once per distinct URL per run. A terminal snapshot is
 * acknowledged by its question; snoozed snapshots are offered again after seven
 * days. New terminal states are not hidden by an earlier acknowledgement. */
export function checkPrDrift(store: TaskStore, stateDir: string, lookup: PrLookup, opts: { dryRun?: boolean; now?: Date } = {}): PrDriftReport {
  const report: PrDriftReport = { tasks: 0, checked: 0, alreadyAsked: 0, findings: [], errors: [], ghMissing: false };
  const decisions = listDecisions(stateDir);
  const cache = new Map<string, ReturnType<PrLookup>>();
  const now = (opts.now ?? new Date()).getTime();
  for (const t of store.list()) {
    if (!isOpen(t)) continue;
    const urls = prUrlsOf(t);
    if (!urls.length) continue;
    report.tasks++;
    const terminal: Terminal[] = [];
    const context: string[] = [];
    for (const url of urls) {
      let r = cache.get(url);
      if (!r) {
        r = lookup(url);
        cache.set(url, r);
        if (r.ok) report.checked++;
      }
      if (!r.ok) {
        if (r.missing) {
          report.ghMissing = true;
          return report;
        }
        report.errors.push({ task: t.id, url, error: r.error });
        context.push(`${url}: unavailable (lookup failed)`);
        continue;
      }
      const state = r.pr.state.toUpperCase();
      if (!["OPEN", "MERGED", "CLOSED"].includes(state)) {
        report.errors.push({ task: t.id, url, error: `unrecognized PR state ${state}` });
        context.push(`${url}: unavailable (unknown state)`);
        continue;
      }
      const at = (state === "MERGED" ? r.pr.mergedAt : r.pr.closedAt) ?? "";
      context.push(`${url}: ${state === "CLOSED" ? "closed without merging" : state.toLowerCase()}${at ? ` on ${at.slice(0, 10)}` : ""}`);
      if (state !== "OPEN") terminal.push({ url, state: state === "MERGED" ? "merged" : "closed", at });
    }
    if (!terminal.length) continue;
    const signature = fingerprint(terminal);
    const prior = decisions.filter((d) => d.asked_by.kind === "task" && d.asked_by.ref === t.id);
    // listDecisions is newest first. An expired snooze must not be hidden by an
    // older unanswered question or an earlier acknowledgement of this snapshot.
    const same = prior.find((d) => d.context?.split("\n").includes(`${stateMarker}${signature}`));
    const snoozed = same?.answer?.choice === PR_DRIFT_SNOOZE;
    const acknowledged = same
      ? (!snoozed || Date.parse(same.answer!.at) + SNOOZE_MS > now)
      : terminal.every((s) => prior.some((d) => legacyAcknowledges(d, s)));
    if (acknowledged) {
      report.alreadyAsked += terminal.length;
      continue;
    }
    const question = terminal.length === 1
      ? questionFor(t.id, terminal[0].state, terminal[0].at.slice(0, 10) || "an unknown date")
      : `${t.id}: ${terminal.length} linked PRs merged or closed; what acceptance work remains?`;
    // Keep the machine marker and instructions within the decisions API's 2K
    // context budget. The task retains the complete list of linked PRs.
    const lead = `${t.key ?? t.id} "${t.title.slice(0, 180)}" remains ${t.status}.\n${t.waiting_on ? `Waiting on: ${t.waiting_on.slice(0, 300)}\n` : ""}`;
    const instructions = `\n${stateMarker}${signature}\nRaised by ${PR_DRIFT_JOB}. PR completion does not prove task acceptance. Check all task criteria and remaining release/manual work. Keep open or reconcile manually acknowledges these states; snooze asks again after 7 days. Every answer is added to task notes; no answer changes task status or schedules work.`;
    const budget = 2000 - lead.length - instructions.length - 80;
    let details = context.join("\n");
    if (details.length > budget) details = `${details.slice(0, Math.max(0, budget))}\n…See task for all ${urls.length} linked PRs.`;
    let decision: string | undefined;
    if (!opts.dryRun) decision = askDecision(stateDir, {
      question,
      options: ["Keep open; acceptance work remains", "Reconcile task manually", PR_DRIFT_SNOOZE],
      allow_other: true,
      context: lead + details + instructions,
      asked_by: { kind: "task", ref: t.id },
    }).id;
    for (const s of terminal) report.findings.push({ task: t.id, url: s.url, state: s.state, date: s.at.slice(0, 10) || "an unknown date", question, ...(decision ? { decision } : {}) });
  }
  return report;
}
