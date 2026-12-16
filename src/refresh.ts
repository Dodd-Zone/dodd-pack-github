import path from "node:path";
import { parseArgs } from "node:util";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { createGithubReader, describeGithubFailure, reviewsUnread } from "./index.ts";

/** The sentence for a failure that left the review requests intact: which other searches failed, and why. */
function otherSearches(result: { failed?: string[]; detail?: string }): string {
  const names = (result.failed ?? []).map(kind => kind === "mine" ? "your pull requests" : "your assigned issues");
  const what = names.length ? names.join(" and ") : "Other GitHub searches";
  return `Review requests were read in full. ${what[0].toUpperCase()}${what.slice(1)} could not be read. ${describeGithubFailure((result.detail ?? "").split("\n"))}`;
}

export async function refreshGithub(args = process.argv.slice(2)) {
  const { values } = parseArgs({
    args,
    options: { workspace: { type: "string" }, owner: { type: "string" } },
  });
  if (!values.workspace) throw new Error("Pass --workspace <workspace path>.");
  const cache = path.join(path.resolve(values.workspace), ".dodd", "cache");
  const reader = createGithubReader({ cacheFile: path.join(cache, "github-inbound.json") });
  const result = await reader.refresh(values.owner ?? process.env.DODD_GH_OWNER?.trim() ?? null);
  const reviews = result.rows.filter(row => row.type === "pr-review");
  const count = `${reviews.length} pull request${reviews.length === 1 ? "" : "s"} awaiting review`;
  // An unread source is never a count of zero: say it could not be read. Only the review-requested search
  // matters here: when just your pull requests or issues failed, the review list is complete.
  const unread = reviewsUnread(result);
  const summary = !unread ? count : reviews.length ? `${count} (list incomplete)` : "Review requests could not be checked";
  const escape = (text: string) => text.replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
  const rows = reviews.map(row =>
    `<tr><td class="k">${escape(row.key)}</td><td>${escape(row.title ?? row.key)}</td></tr>`,
  ).join("");
  // The dashboard is dark and the frame sets no colours of its own, so the page carries the
  // app's (canvas, text, separator) and fills the frame at any width.
  const style = "html{color-scheme:dark}body{margin:0;padding:16px;background:#05090a;color:#e8edeb;font:14px/1.5 system-ui,sans-serif;box-sizing:border-box;overflow-wrap:anywhere}" +
    "h1{font-size:18px;margin:0 0 8px}p{margin:8px 0}.muted{color:#919897;font-size:12px}table{width:100%;border-collapse:collapse}" +
    "td{padding:8px 12px 8px 0;border-bottom:1px solid #30393c;vertical-align:top}td.k{width:1%;white-space:nowrap;font:12px ui-monospace,Consolas,monospace;color:#919897}" +
    "details{margin:8px 0}summary{cursor:pointer;color:#919897}pre{white-space:pre-wrap;font:12px ui-monospace,Consolas,monospace;color:#919897}" +
    "@media(max-width:520px){td{display:block;padding:2px 0}td.k{border:0;padding-top:10px}}";
  const problem = result.error
    ? `<p>${escape(unread ? result.error : otherSearches(result))}</p>${result.detail ? `<details><summary>Details</summary><pre>${escape(result.detail)}</pre></details>` : ""}`
    : "";
  const html = `<style>${style}</style>
    <h1>Review queue</h1><p>${escape(summary)}</p>
    ${problem}
    <table><tbody>${rows}</tbody></table>
    <p class="muted">Checked ${escape(result.fetchedAt ?? new Date().toISOString())}</p>`;
  writeFileAtomic(path.join(cache, "pack-pages", "github-reviews", "reviews.json"), JSON.stringify({ html, summary }) + "\n");
  console.log(summary);
  if (result.error) process.exitCode = 1;
}
