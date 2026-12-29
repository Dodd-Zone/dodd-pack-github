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
  let failing = false;
  const stub = mock.method(childProcess, "spawn", (command: string, args: string[]) => {
    assert.equal(command, "gh");
    calls++;
    const query = args.find(arg => arg.startsWith("q=")) ?? "";
    const owner = query.match(/ user:([\w-]+)/)?.[1] ?? args.at(-1);
    if (owner === "unavailable" && query.includes("user-review-requested:")) {
      return spawn(process.execPath, ["-e", "process.exit(1)"]);
    }
    // "issuesdown": no review requests, and only the issues search fails (a rate limit).
    if ((owner === "issuesdown" || owner === "ssoall") && args[0] !== "api") {
      return spawn(process.execPath, ["-e", "process.stderr.write('API rate limit exceeded'); process.exit(1)"]);
    }
    if (args[0] === "search") assert.equal(args[args.indexOf("--limit") + 1], "501", "one more than the 500 that are shown, to know when the list was cut off");
    if (owner === "manyissues" && args[0] === "search") {
      return spawn(process.execPath, ["-e", "process.stdout.write(JSON.stringify(Array.from({ length: 501 }, (_, n) => ({ number: n + 1, repository: { nameWithOwner: 'manyissues/project' } }))))"]);
    }
    // "ssopages": the first page holds only requests this account may not see, the second page three it may.
    if (owner === "ssopages" && query.includes("user-review-requested:")) {
      const next = args.includes("after=1");
      const nodes = next ? [1, 2, 3].map(number => ({ number, repository: { nameWithOwner: "ssopages/project" } })) : Array(50).fill(null);
      const answer = { data: { search: { pageInfo: { hasNextPage: !next, endCursor: "1" }, nodes } } };
      return spawn(process.execPath, ["-e", "process.stdout.write(process.argv[1]); process.exitCode = Number(process.argv[2])", JSON.stringify(answer), next ? "0" : "1"]);
    }
    const node = { number: 1, repository: { nameWithOwner: owner + "/project" }, title: "<script>Review</script>" };
    // "both": the same pull request is awaiting review and authored by the user.
    // "mixed": one review request, one authored pull request and one assigned issue, all different.
    const authored = owner === "mixed" && query.includes("author:") ? [{ ...node, number: 2 }] : [];
    const nodes = owner === "issuesdown" ? [] : query.includes("user-review-requested:") || owner === "both" ? [node] : authored;
    const issues = owner === "mixed" ? [{ number: 3, repository: { nameWithOwner: "mixed/project" }, title: "Assigned issue" }] : [];
    // "sso": one organization wants a single sign-on: gh prints the rest and exits 1. "ssoall": the issues search fails, too.
    if ((owner === "sso" || owner === "ssoall") && args[0] === "api") {
      const partial = { data: { search: { nodes: query.includes("user-review-requested:") ? [node, null] : [] } }, errors: [{ type: "FORBIDDEN" }] };
      return spawn(process.execPath, ["-e", "process.stdout.write(process.argv[1]); process.stderr.write('gh: Resource protected by organization SAML enforcement.'); process.exitCode = 1", JSON.stringify(partial)]);
    }
    // "many": 73 review requests on two pages. "endless": every page names a next one.
    if ((owner === "many" || owner === "endless") && query.includes("user-review-requested:")) {
      const page = Number(args.find(arg => arg.startsWith("after="))?.slice(6) ?? 0);
      const size = owner === "many" && page ? 23 : 50;
      const found = Array.from({ length: size }, (_, n) => ({ ...node, number: page * 50 + n + 1 }));
      const pageInfo = { hasNextPage: owner === "endless" || !page, endCursor: String(page + 1) };
      return spawn(process.execPath, ["-e", "process.stdout.write(process.argv[1])", JSON.stringify({ data: { search: { pageInfo, nodes: found } } })]);
    }
    // "nolist": answers without their lists. "silent": no answer at all, and still no error from gh.
    if ((owner === "nolist" || owner === "silent") && failing) {
      return spawn(process.execPath, ["-e", "process.stdout.write(process.argv[1])", owner === "silent" ? "" : args[0] === "api" ? '{"data":{"search":null}}' : "{}"]);
    }
    // "split": the two bytes of one letter come in two chunks.
    if (owner === "split" && query.includes("user-review-requested:")) {
      const bytes = JSON.stringify({ data: { search: { nodes: [{ ...node, title: "Prüfung" }] } } });
      return spawn(process.execPath, ["-e", "const b = Buffer.from(process.argv[1]), at = b.indexOf(0xc3) + 1; process.stdout.write(b.subarray(0, at)); setTimeout(() => process.stdout.write(b.subarray(at)), 200)", bytes]);
    }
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
    const sso = await reader.read("sso");
    assert.deepEqual(sso.rows.map(row => row.key), ["sso/project#1"], "an organization that refuses does not hide the other requests");
    assert.match(sso.error ?? "", /incomplete\. GitHub refused the request/, "and the error still says that some are missing");
    const all = await reader.read("ssoall");
    assert.equal(all.rows.length, 1);
    assert.match(all.error ?? "", /^3 of 3 GitHub searches failed, so this list is incomplete/, "a list with a row is not called empty");
    const many = await reader.read("many");
    assert.deepEqual([many.rows.length, many.error], [73, undefined], "review requests past the first 50 are read");
    const endless = await reader.read("endless");
    assert.equal(endless.rows.length, 500);
    assert.match(endless.error ?? "", /incomplete\. There are more than 500 results/, "a list that is cut off says so, and why");
    const manyIssues = await reader.read("manyissues");
    assert.equal(manyIssues.rows.length, 500);
    assert.deepEqual(manyIssues.failed, ["issues"], "an issue list that is cut off says so");
    const ssoPages = await reader.read("ssopages");
    assert.equal(ssoPages.rows.length, 3, "requests on the pages after a refusal are shown");
    assert.deepEqual(ssoPages.failed, ["reviews"], "and the list still says that some are missing");
    assert.equal((await reader.read("split")).rows[0].title, "Prüfung", "a letter split across two chunks stays whole");
    for (const owner of ["nolist", "silent"]) {
      failing = false;
      const file = path.join(dir, `${owner}.json`);
      const good = await createGithubReader({ cacheFile: file }).refresh(owner);
      assert.deepEqual([good.rows.length, good.error], [1, undefined]);
      const before = fs.readFileSync(file, "utf8");
      failing = true;
      const without = await createGithubReader({ cacheFile: file }).refresh(owner);
      assert.deepEqual([...without.failed ?? []].sort(), ["issues", "mine", "reviews"], `${owner}: an answer without its list is no empty list`);
      assert.match(without.error ?? "", /could not be read/);
      assert.equal(fs.readFileSync(file, "utf8"), before, `${owner}: and the saved list stays`);
    }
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
    const shared = path.join(dir, "shared.yaml");
    fs.writeFileSync(shared, original);
    fs.rmSync(config);
    let linked = true;
    try {
      fs.symlinkSync(shared, config);
    } catch {
      linked = false; // Windows without the right to make links
      console.log("skipped: a linked dodd.config.yaml (this system makes no links)");
    }
    if (linked) {
      assert.equal(installGithub(dir, packageRoot), true);
      assert.ok(fs.lstatSync(config).isSymbolicLink(), "a linked dodd.config.yaml stays a link");
      assert.equal(fs.readFileSync(shared, "utf8"), installed, "and the file it points to is written");
    }
    const { createDashboardProvider } = await import("./provider.ts");
    const provider = createDashboardProvider({ cacheDir: path.join(dir, "attention-cache"), config: {} });
    const attentionFor = async (owner: string) => {
      const reader2 = createGithubReader({ cacheFile: path.join(dir, "attention-" + owner + ".json") });
      return provider.attention("github", await reader2.refresh(owner));
    };
    assert.equal(await attentionFor("issuesdown"), null, "only the issues search failed: the review requests were read, so zero is a true zero and there is nothing to say");
    assert.equal((await attentionFor("unavailable"))?.title, "Review requests could not be checked", "the review search failed: say so");
    const waiting = [{ type: "pr-review", age_iso: "2026-12-01T00:00:00Z" }];
    assert.equal(provider.attention("github", { rows: waiting, error: "x", failed: ["issues"] })?.reason, "Review requested", "reviews read, issues not: the list is complete");
    assert.match(String(provider.attention("github", { rows: waiting, error: "x", failed: ["reviews"] })?.reason), /incomplete/);
    console.log("GitHub reader owner isolation, shared refresh and disk compatibility passed");
  } finally {
    stub.mock.restore();
    syncBuiltinESMExports();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });

