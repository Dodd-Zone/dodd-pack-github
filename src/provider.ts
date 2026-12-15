import path from "node:path";
import { createGithubReader, reviewsUnread, type GithubSearch } from "./index.ts";
import { githubTable } from "./table.ts";

export const version = 1;

export function createDashboardProvider(context: { cacheDir: string; config: Record<string, unknown> }) {
  const reader = createGithubReader({ cacheFile: path.join(context.cacheDir, "github-inbound.json") });
  const owner = () => process.env.DODD_GH_OWNER?.trim() ||
    (typeof context.config.owner === "string" ? context.config.owner.trim() : "") || null;
  return {
    readSource: async () => {
      const source = await reader.read(owner());
      return { ...source, table: githubTable(source) };
    },
    cachedSource: () => {
      const source = reader.cached(owner());
      return source ? { ...source, table: githubTable(source) } : null;
    },
    attention: (_id: string, source: {
      rows: { type: string; archived?: boolean; age_iso?: string }[];
      error?: string;
      failed?: GithubSearch[];
    } | null) => {
      const reviews = (source?.rows ?? []).filter(row => !row.archived && /review/i.test(row.type));
      // Another search failing (your pull requests, your issues) does not make the review requests unknown.
      if (!reviews.length) {
        return source?.error && reviewsUnread(source) ? {
          severity: "notice", title: "Review requests could not be checked",
          reason: source.error.split("\n")[0], href: "/inbound?tab=github",
        } : null;
      }
      const oldest = reviews.map(row => row.age_iso).filter((value): value is string => !!value).sort()[0];
      return {
        severity: "attention",
        title: `${reviews.length} pull request${reviews.length === 1 ? "" : "s"} awaiting review`,
        reason: reviewsUnread(source) ? "Review requested, and the list is incomplete" : "Review requested", href: "/inbound?tab=github", when: oldest,
      };
    },
  };
}
