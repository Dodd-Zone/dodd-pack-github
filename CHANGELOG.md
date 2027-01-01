# Changelog

## Unreleased

## 0.3.7 (2027-01-04)

- **Changed:** Works with Dodd core 0.67.
- **Fixed:** The README says where to download the pack and what the install command does.
- **Security:** Names of files and commits from other repositories reach agents only as quoted data, `gh` in the current folder is never started, and an answer from GitHub without its list is an error, no longer an empty list.

### Upgrade notes

None.

## 0.3.6 (2026-12-25)

- **Fixed:** Two upstream-watch commands at the same moment no longer undo each other
- **Fixed:** Review requests and pull request links no longer go missing without a word
- **Removed:** The page Review queue is gone: review requests are in Inbound and Review, and nothing filled the page by itself.

### Upgrade notes

See `changelog/0.3.6.md` for the steps (Before, Automatic, After, Optional, Verify).

## 0.3.5 (2026-12-24)

- **Changed:** Support Dodd 0.66.x — host.core is >=0.60.0 <0.67.0. The minimum core version is unchanged.
- **Changed:** The README shows its pictures in dark only, like the app.
- **Changed:** Texts no longer name the Today and Needs you pages, so they are true before and after Dodd renames them.

### Upgrade notes

None.

## 0.3.4 (2026-12-22)

- **Changed:** Support Dodd 0.65.x — host.core is >=0.60.0 <0.66.0. The minimum core version is unchanged.
- **Changed:** The README has a new banner with the green and platinum logo, and a version of it for phones.
- **Security:** A manual CI run tests only a released core: core-ref must be a vX.Y.Z tag.
- **Security:** Pin CI actions to reviewed commits so moving a version tag cannot change what runs.

### Upgrade notes

None.

## 0.3.3 (2026-12-19)

- **Changed:** Support Dodd 0.64.x — host.core is >=0.60.0 <0.65.0. The minimum core version is unchanged.

### Upgrade notes

None.

## 0.3.2 (2026-12-18)

- **Fixed:** The PR drift and upstream watch jobs no longer call the retired core environment helper. For manual runs, use `DODD_*` variables. The jobs no longer copy `JARVIS_*` settings into the environment.
- **Changed:** The pack now supports core 0.62.x and 0.63.x. The supported range is `>=0.60.0 <0.64.0`. The contract test checks both new minor versions and verifies that core 0.64.0 holds the pack.

- **Added:** The release caller `.github/workflows/pack-release.yml` is active: a manual dispatch rehearses the read-only build, and a stable published release builds, attests and publishes the pack artifact through the Dodd-Zone/.github workflows at one reviewed commit.
- **Changed:** Candidate CI keeps both released cores and reports the fresh bundle inventory for the pack release pilot.

- **Security:** Updates yaml from 2.6.1 to 2.9.0 (GHSA-48c2-rrv3-qjmp, moderate: a stack overflow on deeply nested YAML; the parser is bundled into `dist/install.mjs` and `dist/upstream-watch.mjs`, which are rebuilt).
- **Security:** Updates the build tool esbuild (a development dependency, never shipped) from 0.28.0 to 0.28.1, which closes one low-severity advisory (GHSA-g7r4-m6w7-qqqr, two Dependabot alerts). It writes a different small module helper into the rebuilt `dist/` files.
- **Changed:** CI now tests against core 0.60.0 and 0.61.0, and checks on every pull request that the committed `dist/` equals a fresh build against core 0.60.0.

### Upgrade notes

- **Before:** Replace any `JARVIS_*` variables in manual job invocations with their `DODD_*` equivalents. If the workspace uses `dodd.packs.lock.json`, back it up and refresh the GitHub entry to 0.3.2 and its new installed artifact identity.
- **Verify:** Open `/inbound?tab=github` and check that System > Jobs lists `task-pr-drift` and `upstream-watch`.

## 0.3.1 (2026-12-16)

- **Changed:** Supports core 0.61: `host.core` is now `>=0.60.0 <0.62.0` (was `>=0.60.0 <0.61.0`), so the pack stays active on core 0.60.x and 0.61.x. The core files the upstream-watch job loads by path did not change between core 0.60.0 and 0.61. The reader's `detail` field shows in the dashboard's Details fold on core 0.61; on core 0.60 the sentence is shown without it. The contract self-test now expects core 0.60.0, 0.60.99, 0.61.0 and 0.61.99 to activate the pack and core 0.53.0, 0.59.99 and 0.62.0 to hold it.
- **Changed:** A GitHub failure is one plain sentence that names the source and what to do ("1 of 3 GitHub searches failed, so this list is incomplete. The GitHub CLI is not signed in. Run `gh auth login`."), not the `gh` message with its exit code and environment variable. The tool's own words are kept in a new `detail` field of the reader's result; the review queue page shows them in a Details fold.
- **Changed:** The Review queue snapshot page uses the dashboard's dark colours and fills its frame at any width (it was a white page with black text), and says "Review requests could not be checked" instead of an empty count when GitHub could not be read. That is said only when the review-requested search failed: when just your pull requests or issues could not be read, the review count stands. A 403 is reported as a refusal (not always a rate limit), and "gh was not found" only when the operating system says so.

### Upgrade notes

- **Before:** if the workspace has a `dodd.packs.lock.json`, back it up, then refresh the GitHub entry to version 0.3.1 and its new installed artifact identity. The pack stays active on core 0.60.x and 0.61.x.
- **Verify:** `/inbound?tab=github` lists the same rows; when GitHub cannot be read, the source says so in one plain sentence; System > Jobs lists `task-pr-drift` and `upstream-watch`.

## 0.3.0 (2026-12-15)

First public release, from the Dodd-Zone organization.

- **Changed:** `host.core` is now `>=0.60.0 <0.61.0` (was `>=0.51.0 <0.54.0`). `dist/` is rebuilt against core v0.60.0: the bundled core code no longer names a private pack. No change to the provider, the reviews page or either job. `scripts/contract.selftest.mjs` checks the gate for core 0.53.0, 0.59.99, 0.60.0, 0.60.99 and 0.61.0.
- **Changed:** CI uses GitHub-hosted runners and an anonymous checkout of the core at tag `v0.60.0`; the repository starts from one snapshot commit.

### Upgrade notes

- **Before:** install this release before or together with core 0.60.0: a core outside `>=0.60.0 <0.61.0` holds the pack (`core-out-of-range`). If the workspace has a `dodd.packs.lock.json`, back it up and refresh the GitHub entry to version 0.3.0, source `dodd-zone`, and its new artifact identity.
- **Verify:** `/inbound?tab=github` lists the same rows; System > Jobs lists `task-pr-drift` and `upstream-watch`.

## 0.2.1 (2026-12-15)

- **Changed:** Supports core 0.53: `host.core` is now `>=0.51.0 <0.54.0` (was `>=0.51.0 <0.53.0`), tested on core 0.51.0 and core 0.53.0. `dist/` is rebuilt against core v0.53.0; no pack code changed. `scripts/contract.selftest.mjs` checks the gate for core 0.53.0, 0.53.99 and 0.54.0.

### Upgrade notes

- **Before:** install this release before or together with core 0.53.0: core 0.53.0 holds GitHub 0.2.0 (`core-out-of-range`). If the workspace has a `dodd.packs.lock.json`, back it up and refresh the GitHub entry to 0.2.1 and its new artifact identity.
- **Verify:** `/inbound?tab=github` lists the same rows; System > Jobs lists `task-pr-drift` and `upstream-watch`.

## 0.2.0

- **Added:** `dodd.pack.yaml`, a `dodd.pack/1` manifest with `host.core: ">=0.51.0 <0.53.0"` (tested on core 0.51.0 and core stage), the provider, the `reviews` page and both jobs as declared contributions, and the core files the pack uses under `x-core-internals`. All three modules stay.
- **Added:** the `dist/` release rule: `dist/` is committed only by the release commit, and `scripts/check-dist.mjs --release` proves it is byte-equal to a fresh build. CI runs it on release branches and tags.
- **Added:** `scripts/contract.selftest.mjs` and CI (typecheck, self-tests, dist check, contract self-test on core `stage` and `v0.51.0`).
- **Changed:** Node 24 or newer (was 22), as for the other Dodd packs.
- **Changed:** `dist/THIRD_PARTY_NOTICES.txt` is written with LF endings, so it is the same bytes on every platform.
- First release: it also carries everything below, which was prepared as 0.1.0.

### Upgrade notes

- **Before:** nothing; `dist/provider.cjs` and the module and job IDs are unchanged.
- **Automatic:** on core 0.51 or later the pack stays active. Core 0.50.x is outside `host.core`: the gate holds the pack there.
- **Verify:** `/inbound?tab=github` lists the same rows and saved filters; System > Jobs lists `task-pr-drift` and `upstream-watch`.

### Earlier changes in this release

- Ship the GitHub Inbound provider, review snapshots, installer and PR drift
  job as an independently installable pack.
- Preserve existing GitHub module and job IDs, review cache and archive keys.
- Mark review requests as decision requests (`decision: { kind: "review-request" }`) for Dodd's Inbound contract, so they appear in Review and Inbound as one item. Routine pull requests and issues stay in Inbound only.
- Keep one row per pull request when it is both awaiting your review and yours. Saved caches from earlier builds still load.
