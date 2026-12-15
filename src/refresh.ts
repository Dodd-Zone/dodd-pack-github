import path from "node:path";
import { parseArgs } from "node:util";
import { writeFileAtomic } from "@dodd/core-lib/fs-atomic";
import { createGithubReader } from "./index.ts";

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
  const summary = result.error
    ? "GitHub results are incomplete."
    : `${reviews.length} pull request${reviews.length === 1 ? "" : "s"} awaiting review`;
  const escape = (text: string) => text.replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
  const rows = reviews.map(row =>
    `<tr><td>${escape(row.key)}</td><td>${escape(row.title ?? row.key)}</td></tr>`,
  ).join("");
  const html = `<style>body{font:16px system-ui;margin:24px}table{width:100%;border-collapse:collapse}td{padding:12px;border-bottom:1px solid #ddd}</style>
    <h1>Review queue</h1><p>${escape(summary)}</p>
    ${result.error ? `<p>${escape(result.error)}</p>` : ""}
    <table><tbody>${rows}</tbody></table>
    <p>Checked ${escape(result.fetchedAt ?? new Date().toISOString())}</p>`;
  writeFileAtomic(path.join(cache, "pack-pages", "github-reviews", "reviews.json"), JSON.stringify({ html, summary }) + "\n");
  console.log(summary);
  if (result.error) process.exitCode = 1;
}
