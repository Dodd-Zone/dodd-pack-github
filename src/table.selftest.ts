import assert from "node:assert/strict";
import type { GithubRow } from "./index.ts";
import { githubTable } from "./table.ts";
import type { DashboardCell } from "./table-contract.ts";

// What Inbound > GitHub is sent for one row of each kind, cell by cell: a changed word, colour or filter shows here.
const pull = (number: number, type: string, meta: Record<string, unknown>): GithubRow => ({
  source: "github", srcLabel: "GitHub", type, key: `sample/app#${number}`, title: `Change ${number}`,
  url: `https://github.com/sample/app/pull/${number}`, age_iso: "2026-12-01T08:00:00Z",
  meta: { repo: "app", pr: `#${number}`, state: "OPEN", draft: false, ci: "none", decision: "", comments: 0, unresolved: 0, ...meta },
});
const table = githubTable({ cached: false, rows: [
  pull(1, "pr-review", { ci: "running" }),
  pull(2, "pr-mine", { ci: "passing", decision: "APPROVED", comments: 1 }),
  pull(3, "pr-mine", { ci: "failing", decision: "CHANGES_REQUESTED", unresolved: 2, comments: 5 }),
  pull(4, "pr-mine", { draft: true }),
  { source: "github", srcLabel: "GitHub", type: "issue", key: "sample/app#5", title: "Issue 5", url: "https://github.com/sample/app/issues/5",
    age_iso: "2026-12-01T08:00:00Z", meta: { repo: "app", issue: "#5", state: "open" } },
] });

/** A cell as one word: its text, with its colour in brackets, or "quiet". */
const drawn = (cell: DashboardCell) => cell.text + (cell.tone ? ` [${cell.tone}]` : cell.quiet ? " [quiet]" : "");
const rows = Object.fromEntries(Object.entries(table.items).map(([key, { cells, filters }]) => [key.slice("sample/app".length), [...cells.slice(2, 6).map(cell => cell.map(drawn).join(", ")), filters.join(" ").trim()]]));
assert.deepEqual(rows, {
  // "running" with the tone "warn" is how a table asks for the look of what still runs. Dodd 0.66.0 and newer draw it so, without a
  // warning's colour; the tone "running" itself would make every older Dodd refuse the whole table.
  "#1": ["review", "running [warn]", "", "open", "review"],
  "#2": ["mine", "passing [ok]", "approved [ok], 1 comment", "open", "mine"],
  "#3": ["mine", "failing [danger]", "changes requested [danger], 2 unresolved [warn], 5 comments", "open", "mine work"],
  "#4": ["mine", "no checks [quiet]", "draft [quiet]", "open", "mine"],
  "#5": ["issue", "", "", "open", "issues"],
});
assert.deepEqual(table.columns.map(({ header }) => header), ["#", "Title", "Kind", "CI", "Review", "State", "Updated"]);
assert.deepEqual(table.filters.map(({ label }) => label), ["All", "Awaiting my review", "My PRs", "Needs work", "Issues"]);
console.log("GitHub table: one row of each kind, cell by cell, passed");
