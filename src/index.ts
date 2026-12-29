import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { withoutMcpBridgeCredentials } from "@dodd/core-lib/mcp-bridge-env";
const GH_TIMEOUT_MS = 15_000;
const GH_CACHE_MS = 60_000;
/** Pages of 50 pull requests read per search. */
const GH_MAX_PAGES = 10;
/** Rows read per search. One more is asked of the issue search, to know when it was cut off. */
const GH_MAX_ROWS = GH_MAX_PAGES * 50;
/** A personal review request is an explicit request for the owner's decision (Dodd's Inbound contract). */
const REVIEW_DECISION = { kind: "review-request", label: "Review requested" } as const;
export interface GithubRow {
  source: string;
  srcLabel: string;
  type: string;
  key: string;
  title?: string;
  url?: string;
  age_iso?: string;
  age?: string;
  meta?: Record<string, unknown>;
  raw?: unknown;
  /** An explicit request for the owner's decision. Dodd shows the row in Review as well as Inbound. */
  decision?: { kind: string; label?: string };
}
export interface GithubResult {
  rows: GithubRow[];
  cached: boolean;
  fetchedAt?: string;
  /** One plain sentence: which source failed, why, and what to do. */
  error?: string;
  /** The tool's own words for the failure (the gh message), for a details fold. Never the headline. */
  detail?: string;
  /** Which of the three searches could not be read (kept in memory with the error, never saved). Absent
   *  with an `error` means unknown: treat every search as unread. */
  failed?: GithubSearch[];
  hint?: string;
}
export type GithubSearch = "reviews" | "mine" | "issues";

/** Whether the review-requested search is the one that failed: only then are review requests unread. */
export function reviewsUnread(source: { error?: string; failed?: GithubSearch[] } | null | undefined): boolean {
  if (!source?.error) return false;
  return source.failed ? source.failed.includes("reviews") : true;
}
export interface GithubReaderOptions {
  cacheFile: string;
  warn?: (message: string, fields: Record<string, unknown>) => void;
}
// Shape of a GitHub PR/issue record as returned by `gh search --json`.
interface GhRecord {
  number?: unknown;
  title?: unknown;
  repository?: { name?: unknown; nameWithOwner?: unknown };
  url?: unknown;
  updatedAt?: unknown;
  createdAt?: unknown;
  state?: unknown;
  // Pull requests from the GraphQL search (GH_PR_QUERY) only.
  isDraft?: unknown;
  reviewDecision?: string | null;
  comments?: { totalCount?: number };
  reviewThreads?: { nodes?: { isResolved?: boolean }[] };
  commits?: { nodes?: { commit?: { statusCheckRollup?: { state?: string } | null } }[] };
}


/** What went wrong, in one plain sentence. The raw gh message (an exit code, a query name, an
 *  environment variable) is not a sentence for the owner: it goes in `detail`. */
export function describeGithubFailure(messages: string[]): string {
  const raw = messages.join("\n");
  // "gh is missing" is only the operating system's own message: a GitHub "not found" (a repository, a user) is not it.
  if (/\bENOENT\b|is not recognized|command not found/i.test(raw)) return "The GitHub CLI (gh) was not found. Install it, then run `gh auth login`.";
  if (/gh auth login|GH_TOKEN|GITHUB_TOKEN|not logged in|bad credentials|HTTP 401/i.test(raw)) return "The GitHub CLI is not signed in. Run `gh auth login`.";
  if (/rate limit|abuse detection/i.test(raw)) return "GitHub is limiting searches right now. Try again in a few minutes.";
  // A 403 is not always a limit: an organization's SAML single sign-on, or a token without the scope, refuse too.
  if (/\b403\b|forbidden|SAML/i.test(raw)) return "GitHub refused the request (403). Your account may need access to this organization.";
  if (/timed out/i.test(raw)) return "GitHub did not answer in time.";
  const limit = raw.match(/more than (\d+) results/)?.[1];
  if (limit) return `There are more than ${limit} results; the first ${limit} are shown.`;
  return "GitHub returned an error.";
}

/** Windows looks for a program in the current folder first, so `gh` starts in Node's own one there. */
const CALM_DIR = process.platform === "win32" ? path.dirname(process.execPath) : undefined;

/** Independent reader instance for one workspace cache. */
export function createGithubReader(options: GithubReaderOptions) {
  const log = { warn: options.warn ?? (() => {}) };
  let ghCache: { at: number; key: string; data: GithubResult | null } = {
    at: 0,
    key: "",
    data: null,
  };

  // ============ Source: GitHub via gh CLI ============

  /** Never through a shell: the queries have spaces and braces that cmd.exe would split. See CALM_DIR. */
  function runGh(args: string[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const child = spawn("gh", args, { cwd: CALM_DIR, windowsHide: true, env: withoutMcpBridgeCredentials(process.env) });
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        reject(new Error("gh timed out"));
      }, GH_TIMEOUT_MS);
      // Decoded as a stream: a letter outside ASCII can lie across two chunks.
      child.stdout.setEncoding("utf8").on("data", (d: string) => {
        stdout += d;
      });
      child.stderr.setEncoding("utf8").on("data", (d: string) => {
        stderr += d;
      });
      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0) return reject(Object.assign(new Error(`gh exit ${code}: ${stderr.trim() || "no output"}`), { stdout }));
        try {
          resolve(JSON.parse(stdout)); // no answer at all is not an empty list
        } catch (err) {
          reject(new Error("gh produced invalid JSON: " + (err as Error).message));
        }
      });
    });
  }

  /** One GraphQL search for open pull requests, with what the Inbound table shows
   *  beside each: CI state of the last commit, review decision, draft, and the
   *  review threads (resolved or not) and comment count. Minified: it is passed as
   *  one argument. */
  const GH_PR_QUERY =
    "query($q:String!,$after:String){search(query:$q,type:ISSUE,first:50,after:$after){pageInfo{hasNextPage endCursor} nodes{... on PullRequest{number title url state isDraft createdAt updatedAt reviewDecision repository{name nameWithOwner} comments{totalCount} reviewThreads(first:100){totalCount nodes{isResolved}} commits(last:1){nodes{commit{statusCheckRollup{state}}}}}}}}";

  /** An owner (user or org) is a login: letters, digits, `-`, `_`, `.`. Anything else is not put in a query. */
  const GH_LOGIN = /^[A-Za-z0-9_.-]{1,100}$/;

  interface SearchPage { nodes?: unknown[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string } }
  /** An answer that has no list: nothing was read, which is not the same as nothing being there. */
  const withList = (list: unknown): unknown[] => {
    if (!Array.isArray(list)) throw new Error("GitHub answered without a list");
    return list;
  };
  const pageOf = (res: unknown): SearchPage => (res as { data?: { search?: SearchPage } } | null)?.data?.search ?? {};

  /** Every page of the search. When one fails, what was read goes with the error as `partial`. */
  async function ghPullRequests(search: string, owner: string | null): Promise<unknown[]> {
    const scope = owner && GH_LOGIN.test(owner) ? ` user:${owner}` : "";
    const args = ["api", "graphql", "-f", `query=${GH_PR_QUERY}`, "-f", `q=is:pr is:open archived:false ${search}${scope}`];
    const found: unknown[] = [];
    let after = "";
    let failure: Error | null = null;
    for (let n = 0; n < GH_MAX_PAGES; n++) {
      let page: SearchPage;
      try {
        page = pageOf(await runGh(after ? [...args, "-f", `after=${after}`] : args));
        withList(page.nodes);
      } catch (err) {
        // gh exits 1 for a partial answer too: one organization that wants a single sign-on must not hide the others,
        // nor the pages after this one. A page without any answer has no next page, so it ends the search.
        failure ??= err as Error;
        try {
          page = pageOf(JSON.parse((err as { stdout?: string }).stdout || "null"));
        } catch {
          page = {};
        }
      }
      found.push(...(page.nodes ?? []).filter(Boolean)); // null: a result this account may not see
      if (!page.pageInfo?.hasNextPage || !page.pageInfo.endCursor) {
        if (failure) throw Object.assign(failure, { partial: found });
        return found;
      }
      after = page.pageInfo.endCursor;
    }
    throw Object.assign(failure ?? new Error(`more than ${GH_MAX_ROWS} results`), { partial: found });
  }

  async function fetchGithub(owner: string | null): Promise<{ rows: GithubRow[]; failures: string[]; failed: GithubSearch[] }> {
    // Three parallel queries: review requested from me, my PRs, my issues.
    const issueFields = ["number", "title", "repository", "url", "updatedAt", "state"];

    // Reviews are searched with user-review-requested:@me, because review-requested:@me
    // also matches every pull request a team of the user was asked about.
    const issueQuery = ["search", "issues", "--assignee", "@me", "--state", "open", "--limit", String(GH_MAX_ROWS + 1), "--json", issueFields.join(",")];
    if (owner) issueQuery.push("--owner", owner);

    // A failed search (most often GitHub's rate limit) is reported with the rows that did
    // come back: an empty list alone would read as "nothing is waiting".
    const failures: string[] = [];
    const failed: GithubSearch[] = [];
    const guard = (kind: GithubSearch, what: string, p: Promise<unknown>) =>
      p.catch((err) => {
        log.warn("gh failed", { args: what, error: (err as Error).message });
        failures.push(`${what}: ${(err as Error).message}`);
        failed.push(kind);
        return (err as { partial?: unknown[] }).partial ?? [];
      });
    const [reviewRequested, authored, issues] = await Promise.all([
      guard("reviews", "graphql review-requested", ghPullRequests("user-review-requested:@me", owner)),
      guard("mine", "graphql author", ghPullRequests("author:@me", owner)),
      guard("issues", "search issues", runGh(issueQuery).then((found) => {
        if (withList(found).length <= GH_MAX_ROWS) return found;
        throw Object.assign(new Error(`more than ${GH_MAX_ROWS} results`), { partial: withList(found).slice(0, GH_MAX_ROWS) });
      })),
    ]);

    const rows: GithubRow[] = [];
    for (const pr of asArray(reviewRequested)) rows.push(rowFromGhPR(pr as GhRecord, "pr-review"));
    for (const pr of asArray(authored)) rows.push(rowFromGhPR(pr as GhRecord, "pr-mine"));
    for (const it of asArray(issues)) rows.push(rowFromGhIssue(it as GhRecord));
    return { rows: uniqueByKey(rows), failures, failed };
  }

  /** One row per key: Inbound's row identity, archive entry and table item are all the key. A pull
   *  request that is both awaiting your review and yours keeps its review row (the first one). */
  function uniqueByKey(rows: GithubRow[]): GithubRow[] {
    const seen = new Set<string>();
    return rows.filter((row) => !seen.has(row.key) && !!seen.add(row.key));
  }

  /** Rows saved before the decision marker existed: a review request is a decision request. */
  function withDecision(row: GithubRow): GithubRow {
    return row.type === "pr-review" && !row.decision ? { ...row, decision: REVIEW_DECISION } : row;
  }

  function asArray(v: unknown): unknown[] {
    return Array.isArray(v) ? v : [];
  }

  /** GitHub's check rollup state, as the table says it. `none` is a PR with no checks. */
  type PrCi = "passing" | "failing" | "running" | "none";

  function ciOf(pr: GhRecord): PrCi {
    switch (pr.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state) {
      case "SUCCESS":
        return "passing";
      case "FAILURE":
      case "ERROR":
        return "failing";
      case "PENDING":
      case "EXPECTED":
        return "running";
      default:
        return "none";
    }
  }

  function rowFromGhPR(pr: GhRecord, type: string): GithubRow {
    const updatedAt = pr.updatedAt as string | undefined;
    const createdAt = pr.createdAt as string | undefined;
    const threads = pr.reviewThreads?.nodes ?? [];
    return {
      source: "github",
      srcLabel: "GitHub",
      type,
      ...(type === "pr-review" ? { decision: REVIEW_DECISION } : {}),
      key: `${pr.repository?.nameWithOwner}#${pr.number}`,
      title: pr.title as string | undefined,
      url: pr.url as string | undefined,
      age_iso: updatedAt || createdAt,
      age: ageLabel(updatedAt || createdAt),
      meta: {
        repo: pr.repository?.name,
        pr: "#" + pr.number,
        state: pr.state,
        draft: pr.isDraft === true,
        ci: ciOf(pr),
        decision: pr.reviewDecision ?? "",
        comments: pr.comments?.totalCount ?? 0,
        // Review threads still open (of the first 100 on the PR).
        unresolved: threads.filter((t) => t.isResolved === false).length,
      },
      raw: pr,
    };
  }
  function rowFromGhIssue(it: GhRecord): GithubRow {
    const updatedAt = it.updatedAt as string | undefined;
    return {
      source: "github",
      srcLabel: "GitHub",
      type: "issue",
      key: `${it.repository?.nameWithOwner}#${it.number}`,
      title: it.title as string | undefined,
      url: it.url as string | undefined,
      age_iso: updatedAt,
      age: ageLabel(updatedAt),
      meta: { repo: it.repository?.name, issue: "#" + it.number, state: it.state },
      raw: it,
    };
  }

  /** The warm in-memory result for this owner, if any (keyed by owner, so a config change refetches). */
  function warmGithub(owner: string | null): GithubResult | null {
    return ghCache.data && ghCache.key === (owner ?? "") && Date.now() - ghCache.at < GH_CACHE_MS ? ghCache.data : null;
  }

  // An expired result is served at once, marked with when it was fetched, while one
  // background refresh runs. The last result is also kept on disk for the next start,
  // so only the very first fetch on a machine makes the page wait.
  const GH_DISK = () => options.cacheFile;
  const refreshing = new Map<string | null, Promise<GithubResult>>();

  function fetchAndStoreGithub(owner: string | null): Promise<GithubResult> {
    const active = refreshing.get(owner);
    if (active) return active;
    const pending = (async () => {
      try {
        const { rows, failures, failed } = await fetchGithub(owner);
        const data: GithubResult = { rows, cached: false, fetchedAt: new Date().toISOString() };
        if (failures.length) {
          // Still cached for GH_CACHE_MS: retrying on every page load while the
          // search API is rate-limiting would only extend the limit.
          const why = describeGithubFailure(failures);
          data.error = failures.length >= 3 && !rows.length
            ? `GitHub could not be read, so this list is empty. ${why}`
            : `${failures.length} of 3 GitHub searches failed, so this list is incomplete. ${why}`;
          data.detail = failures.join("\n");
          data.failed = failed;
        }
        ghCache = { at: Date.now(), key: owner ?? "", data };
        if (!failures.length) {
          try {
            writeFileAtomic(GH_DISK(), JSON.stringify({ key: owner ?? "", data }));
          } catch (err) {
            log.warn("github cache not written", { error: (err as Error).message });
          }
        }
        return data;
      } catch (err) {
        log.warn("github fetch failed", { error: (err as Error).message });
        return {
          rows: [],
          cached: false,
          error: `GitHub could not be read. ${describeGithubFailure([(err as Error).message])}`,
          detail: (err as Error).message,
          failed: ["reviews", "mine", "issues"] as GithubSearch[],
        };
      } finally {
        refreshing.delete(owner);
      }
    })();
    refreshing.set(owner, pending);
    return pending;
  }

  /** The last GitHub result for this owner, however old: memory, else disk. */
  function lastGithub(owner: string | null): GithubResult | null {
    if (ghCache.data && ghCache.key === (owner ?? "")) return ghCache.data;
    try {
      const saved = JSON.parse(fs.readFileSync(GH_DISK(), "utf8")) as { key?: string; data?: GithubResult };
      if (saved.key === (owner ?? "") && saved.data && Array.isArray(saved.data.rows)) {
        const data = { ...saved.data, rows: saved.data.rows.map(withDecision) };
        ghCache = { at: 0, key: saved.key, data }; // at 0: stale, refreshed below
        return data;
      }
    } catch {
      /* no saved result yet */
    }
    return null;
  }

  async function read(owner: string | null): Promise<GithubResult> {
    const warm = warmGithub(owner);
    if (warm) return warm;
    const stale = lastGithub(owner);
    if (stale) {
      void fetchAndStoreGithub(owner);
      return { ...stale, cached: true };
    }
    return fetchAndStoreGithub(owner);
  }


  return { read, cached: lastGithub, refresh: fetchAndStoreGithub };
}

function ageLabel(iso?: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const diff = Date.now() - t;
  // A future instant (a calendar event) reads "in 3h".
  const pre = diff < 0 ? "in " : "";
  const min = Math.round(Math.abs(diff) / 60000);
  if (min < 60) return `${pre}${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${pre}${hr}h`;
  const day = Math.round(hr / 24);
  if (day < 14) return `${pre}${day}d`;
  const wk = Math.round(day / 7);
  return `${pre}${wk}w`;
}

