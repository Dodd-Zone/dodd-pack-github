import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dodd-github-reader-"));
  const spawn = childProcess.spawn;
  let calls = 0;
  const stub = mock.method(childProcess, "spawn", (command: string, args: string[]) => {
    assert.equal(command, "gh");
    calls++;
    const query = args.find(arg => arg.startsWith("q=")) ?? "";
    const owner = query.match(/ user:([\w-]+)/)?.[1] ?? args.at(-1);
    if (owner === "unavailable" && query.includes("user-review-requested:")) {
      return spawn(process.execPath, ["-e", "process.exit(1)"]);
    }
    // "issuesdown": no review requests, and only the issues search fails (a rate limit).
    if (owner === "issuesdown" && args[0] !== "api") {
      return spawn(process.execPath, ["-e", "process.stderr.write('API rate limit exceeded'); process.exit(1)"]);
    }
    const node = { number: 1, repository: { nameWithOwner: owner + "/project" }, title: "<script>Review</script>" };
    // "both": the same pull request is awaiting review and authored by the user.
    // "mixed": one review request, one authored pull request and one assigned issue, all different.
    const authored = owner === "mixed" && query.includes("author:") ? [{ ...node, number: 2 }] : [];
    const nodes = owner === "issuesdown" ? [] : query.includes("user-review-requested:") || owner === "both" ? [node] : authored;
    const issues = owner === "mixed" ? [{ number: 3, repository: { nameWithOwner: "mixed/project" }, title: "Assigned issue" }] : [];
    const payload = args[0] === "api" ? { data: { search: { nodes } } } : issues;
    return spawn(process.execPath, ["-e", "process.stdout.write(process.argv[1])", JSON.stringify(payload)]);
  });
  syncBuiltinESMExports();
  try {
    const { createGithubReader } = await import("./index.ts");
    const { githubTable } = await import("./table.ts");
    const cacheFile = path.join(dir, "github-inbound.json");
    const reader = createGithubReader({ cacheFile });
    const [alpha, duplicate, beta] = await Promise.all([
      reader.read("alpha"), reader.read("alpha"), reader.read("beta"),
    ]);
    assert.equal(calls, 6, "same owner shares a refresh, distinct owners use distinct queries");
    assert.equal(alpha, duplicate);
    assert.equal(alpha.rows[0].key, "alpha/project#1");
    assert.equal(beta.rows[0].key, "beta/project#1");
    const saved = fs.readFileSync(cacheFile, "utf8");
    const diskOwner = JSON.parse(saved).key as string;
    const afterRestart = createGithubReader({ cacheFile });
    assert.equal(afterRestart.cached(diskOwner)?.rows[0].key, diskOwner + "/project#1");
    assert.equal(afterRestart.cached("other"), null, "disk cache never crosses owner scope");
    const otherWorkspace = createGithubReader({ cacheFile: path.join(dir, "other.json") });
    assert.equal(otherWorkspace.cached(diskOwner), null, "instances isolate workspace state");
    const partial = await reader.read("unavailable");
    assert.match(partial.error ?? "", /^1 of 3 GitHub searches failed, so this list is incomplete\. GitHub returned an error\.$/);
    assert.match(partial.detail ?? "", /^graphql review-requested: gh exit 1/, "the tool's own words are kept apart, for a details fold");
    assert.doesNotMatch(partial.error ?? "", /gh exit|graphql|GH_TOKEN/, "the headline never shows the tool's sentence");
    const { describeGithubFailure } = await import("./index.ts");
    assert.match(describeGithubFailure(["graphql author: gh exit 4: To get started with GitHub CLI, please run: gh auth login\nAlternatively, populate the GH_TOKEN environment variable"]), /not signed in\. Run \`gh auth login\`\.$/);
    assert.match(describeGithubFailure(["search issues: spawn gh ENOENT"]), /gh\) was not found/);
    assert.match(describeGithubFailure(["search issues: gh exit 1: API rate limit exceeded"]), /limiting searches/);
    assert.match(describeGithubFailure(["gh timed out"]), /did not answer in time/);
    // Only the operating system's own "missing" message means gh is absent; a GitHub "not found" does not, and a 403 is not always a limit.
    assert.equal(describeGithubFailure(["graphql author: gh exit 1: Could not resolve to a Repository: repository not found"]), "GitHub returned an error.");
    assert.match(describeGithubFailure(["bash: gh: command not found"]), /gh\) was not found/);
    assert.match(describeGithubFailure(["search issues: 'gh' is not recognized as an internal or external command"]), /gh\) was not found/);
    assert.match(describeGithubFailure(["graphql author: gh exit 1: HTTP 403: Resource protected by organization SAML enforcement"]), /^GitHub refused the request \(403\)\./);
    assert.match(describeGithubFailure(["graphql author: gh exit 1: HTTP 403: API rate limit exceeded"]), /limiting searches/);
    assert.deepEqual(partial.failed, ["reviews"], "which search failed is kept with the error");
    assert.equal(fs.readFileSync(cacheFile, "utf8"), saved, "partial results preserve last complete disk cache");
    // The Inbound contract: a review request is a decision request with one identity per row key.
    const { inboundDecision, inboundItemId } = await import("@dodd/core-lib/inbound-contract");
    const review = alpha.rows[0];
    assert.equal(review.type, "pr-review");
    assert.equal(inboundDecision(review)?.id, "inbound:" + inboundItemId("github", review.key), "a review request is a decision request");
    const both = await reader.read("both");
    assert.deepEqual(both.rows.map(row => [row.key, row.type]), [["both/project#1", "pr-review"]], "a PR that is both awaiting review and mine is one row, the review one");
    assert.ok(inboundDecision(both.rows[0]), "the surviving row keeps its decision");
    assert.equal(githubTable(both).items["both/project#1"].filters.includes("review"), true);
    // A fresh read: only the personal review request is a decision request; authored pull requests and issues are routine.
    const mixed = await reader.read("mixed");
    const decisionOf = Object.fromEntries(mixed.rows.map(row => [row.type, inboundDecision(row)?.itemId ?? null]));
    assert.deepEqual(decisionOf, { "pr-review": "github:mixed/project#1", "pr-mine": null, issue: null }, "authored pull requests and assigned issues stay routine");
    assert.deepEqual(mixed.rows.filter(row => row.type !== "pr-review").map(row => row.decision), [undefined, undefined], "they carry no decision field at all");
    // A cache written before the decision marker existed: the review row becomes a decision request, others stay routine.
    const legacy = { key: "legacy", data: { cached: false, fetchedAt: "2026-01-01T00:00:00.000Z", rows: [
      { source: "github", srcLabel: "GitHub", type: "pr-review", key: "legacy/project#7", meta: {} },
      { source: "github", srcLabel: "GitHub", type: "pr-mine", key: "legacy/project#8", meta: {} },
    ] } };
    const legacyFile = path.join(dir, "legacy-cache.json");
    fs.writeFileSync(legacyFile, JSON.stringify(legacy));
    const fromLegacy = createGithubReader({ cacheFile: legacyFile }).cached("legacy");
    assert.deepEqual(fromLegacy?.rows.map(row => inboundDecision(row)?.itemId ?? null), ["github:legacy/project#7", null]);
    assert.equal(fs.readFileSync(legacyFile, "utf8"), JSON.stringify(legacy), "reading a legacy cache does not rewrite it");
    const { installGithub } = await import("./install.ts");
    const packageRoot = path.join(dir, "external-github");
    fs.mkdirSync(path.join(packageRoot, "dist"), { recursive: true });
    fs.mkdirSync(path.join(packageRoot, "modules/github"), { recursive: true });
    fs.writeFileSync(path.join(packageRoot, "dist/provider.cjs"), "");
    fs.writeFileSync(path.join(packageRoot, "dist/pr-drift-cli.mjs"), "");
    fs.writeFileSync(path.join(packageRoot, "modules/github/dodd.module.yaml"), "name: github");
    const config = path.join(dir, "dodd.config.yaml");
    const original = "moduleRoots: []\nmodules:\n  github:\n    config: {owner: sample}\njobs:\n  task-pr-drift: {enabled: false}\n# preserve this comment\n";
    fs.writeFileSync(config, original);
    assert.equal(installGithub(dir, packageRoot, true), true);
    assert.equal(fs.readFileSync(config, "utf8"), original, "dry run preserves configuration");
    assert.equal(installGithub(dir, packageRoot), true);
    const installed = fs.readFileSync(config, "utf8");
    assert.ok(installed.includes("owner: sample"));
    assert.ok(installed.includes("enabled: false"));
    assert.ok(installed.includes("# preserve this comment"));
    assert.equal(installGithub(dir, packageRoot), false, "installation is idempotent");
    assert.equal(fs.readFileSync(config, "utf8"), installed);
    const { refreshGithub } = await import("./refresh.ts");
    await refreshGithub(["--workspace", dir, "--owner", "alpha"]);
    const snapshot = JSON.parse(fs.readFileSync(path.join(dir, ".dodd/cache/pack-pages/github-reviews/reviews.json"), "utf8"));
    assert.equal(snapshot.summary, "1 pull request awaiting review");
    assert.ok(snapshot.html.includes("&lt;script&gt;Review&lt;/script&gt;"));
    assert.ok(!snapshot.html.includes("<script>Review"));
    // The page carries the dark app's colours and fills the frame: no white panel, no fixed width.
    assert.match(snapshot.html, /color-scheme:dark/);
    assert.match(snapshot.html, /background:#05090a/);
    assert.doesNotMatch(snapshot.html, /#ddd|[{;]width:\d+px/);
    // An unreadable source is "could not be checked", never a count of zero, and the raw message sits in a fold.
    process.exitCode = 0;
    await refreshGithub(["--workspace", dir, "--owner", "unavailable"]);
    const unread = JSON.parse(fs.readFileSync(path.join(dir, ".dodd/cache/pack-pages/github-reviews/reviews.json"), "utf8"));
    assert.equal(unread.summary, "Review requests could not be checked");
    assert.match(unread.html, /<p>1 of 3 GitHub searches failed, so this list is incomplete\. GitHub returned an error\.<\/p>/);
    assert.match(unread.html, /<details><summary>Details<\/summary><pre>graphql review-requested: gh exit 1/);
    // Only the issues search failed: the review requests were read, so zero is a true zero, on the page and in Today.
    process.exitCode = 0;
    await refreshGithub(["--workspace", dir, "--owner", "issuesdown"]);
    const issuesDown = JSON.parse(fs.readFileSync(path.join(dir, ".dodd/cache/pack-pages/github-reviews/reviews.json"), "utf8"));
    assert.equal(issuesDown.summary, "0 pull requests awaiting review", "a failed issues search does not make review requests unknown");
    assert.match(issuesDown.html, /<p>Review requests were read in full\. Your assigned issues could not be read\. GitHub is limiting searches right now/);
    const { createDashboardProvider } = await import("./provider.ts");
    const provider = createDashboardProvider({ cacheDir: path.join(dir, "attention-cache"), config: {} });
    const attentionFor = async (owner: string) => {
      const reader2 = createGithubReader({ cacheFile: path.join(dir, "attention-" + owner + ".json") });
      return provider.attention("github", await reader2.refresh(owner));
    };
    assert.equal(await attentionFor("issuesdown"), null, "no review requests and the review search worked: nothing to say");
    assert.equal((await attentionFor("unavailable"))?.title, "Review requests could not be checked", "the review search failed: say so");
    const waiting = [{ type: "pr-review", age_iso: "2026-12-01T00:00:00Z" }];
    assert.equal(provider.attention("github", { rows: waiting, error: "x", failed: ["issues"] })?.reason, "Review requested", "reviews read, issues not: the list is complete");
    assert.match(String(provider.attention("github", { rows: waiting, error: "x", failed: ["reviews"] })?.reason), /incomplete/);
    process.exitCode = 0;
    console.log("GitHub reader owner isolation, shared refresh and disk compatibility passed");
  } finally {
    stub.mock.restore();
    syncBuiltinESMExports();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });

