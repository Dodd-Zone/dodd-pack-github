import type { DashboardTable, DashboardCell } from "./table-contract.ts";
import type { GithubResult } from "./index.ts";

/** GitHub presentation stays with its reader, independent of React and Inbound. */
export function githubTable(source: GithubResult): DashboardTable {
  const items: DashboardTable["items"] = Object.create(null);
  for (const row of source.rows) {
    const m = (key: string) => String(row.meta?.[key] ?? "");
    const pr = row.type.startsWith("pr-");
    const filters = [""];
    if (row.type === "pr-review") filters.push("review");
    if (row.type === "pr-mine") filters.push("mine");
    if (row.type === "issue") filters.push("issues");
    if (pr && (m("ci") === "failing" || Number(m("unresolved")) > 0 || m("decision") === "CHANGES_REQUESTED")) filters.push("work");
    const chip = (text: string, tone?: DashboardCell["tone"], quiet?: boolean): DashboardCell => ({ text, kind: "chip", tone, quiet });
    const review: DashboardCell[] = [];
    if (pr) {
      if (m("draft") === "true") review.push(chip("draft", undefined, true));
      if (m("decision") === "CHANGES_REQUESTED") review.push(chip("changes requested", "danger"));
      if (m("decision") === "APPROVED") review.push(chip("approved", "ok"));
      const open = Number(m("unresolved")) || 0;
      const comments = Number(m("comments")) || 0;
      if (open) review.push(chip(`${open} unresolved`, "warn"));
      if (comments) review.push({ text: `${comments} ${comments === 1 ? "comment" : "comments"}` });
    }
    // A Dodd before 0.66.0 refuses a table with the tone "running". From 0.66.0 on, "running" with "warn" is drawn as what still runs, not as a warning.
    const ci = m("ci");
    items[row.key] = {
      group: m("repo") || row.key.split("#")[0] || "unknown",
      sort: row.age_iso ?? "", filters,
      cells: [
        [{ text: m("pr") || m("issue") }],
        [{ text: row.title || row.key, kind: "link", href: row.url }],
        [chip(row.type === "pr-review" ? "review" : row.type === "pr-mine" ? "mine" : "issue")],
        !pr ? [] : [ci === "passing" ? chip(ci, "ok") : ci === "failing" ? chip(ci, "danger") : ci === "running" ? chip(ci, "warn") : chip("no checks", undefined, true)],
        review,
        [{ text: m("state").toLowerCase() }],
        [{ text: row.age_iso ?? "", kind: "age" }],
      ],
    };
  }
  return {
    version: 1,
    columns: [
      { header: "#", mono: true }, { header: "Title", fill: true }, { header: "Kind" },
      { header: "CI" }, { header: "Review" },
      { header: "State", dim: true, optional: true, hideWhenConstant: true },
      { header: "Updated", numeric: true, dim: true, optional: true },
    ],
    filters: [{ id: "", label: "All" }, { id: "review", label: "Awaiting my review" },
      { id: "mine", label: "My PRs" }, { id: "work", label: "Needs work" }, { id: "issues", label: "Issues" }],
    empty: "Nothing from GitHub. Nothing is awaiting your review and you have no open PRs or issues.",
    items,
  };
}
