# Dodd GitHub pack

Adds GitHub review requests, authored pull requests and assigned issues to Dodd.
The pack supplies the GitHub Inbound tab and Today review summary. Its optional
PR drift job flags linked pull requests that have merged or closed.

## Install a built release

Use Node.js 24 or newer, Dodd core 0.60 or 0.61 (`dodd.pack.yaml` declares
`host.core: ">=0.60.0 <0.62.0"`) and the GitHub CLI. Run `gh auth login` for live results.

Unpack the release archive into a persistent directory such as
`<org>/packages/dodd-pack-github`, or clone `https://github.com/Dodd-Zone/dodd-pack-github.git` and check out the release tag (`v0.3.1`): the tag
carries the built `dist/`. Keep `dist`, `modules` and `dodd.pack.yaml` together.
From the pack directory, run:

```sh
node dist/install.mjs --workspace "<workspace>" --dry-run
node dist/install.mjs --workspace "<workspace>"
```

Restart the dashboard and open `/inbound?tab=github`. The built pack runs with
Node directly and carries its JavaScript dependencies. The installer preserves
module settings, job overrides and YAML comments and can be run again.

The GitHub module and `task-pr-drift` job retain their existing IDs. View or change
the job's enabled state and schedule in System > Jobs. To disable the whole pack,
remove its `modules` entry from the workspace's `moduleRoots` and restart.
Saved task links and review archive entries stay in the workspace.

## What the pack declares

`dodd.pack.yaml` is a `dodd.pack/1` contract with three modules (`github`,
`github-reviews`, `upstream-watch`) and four contributions: the `github-provider`
provider (`dist/`), the `reviews` page, and the `task-pr-drift` and `upstream-watch`
jobs. The Inbound source and the Today attention row load with the `github` module.
The provider and the PR-drift job are bundled with the core code they use; the
`upstream-watch` job loads four core files by path (`x-core-internals`).

## Refresh the standalone review page

The optional `github-reviews` module uses a read-only snapshot. Run the following
from the installed pack directory:

```sh
node dist/refresh.mjs --workspace "<workspace>" --owner "<github-owner>"
```

Omit `--owner` to use `DODD_GH_OWNER` or search all visible repositories. A
partial refresh exits with status 1 and preserves the last complete cache. The
page uses the dashboard's dark colours, says in one sentence what could not be
read, and keeps the `gh` message in a Details fold. An unread source reads
"Review requests could not be checked", never zero.

## Build and test from source

Use a compatible Dodd core source checkout with its dependencies already installed.
Build against the core revision the pack will support.

```sh
pnpm install --frozen-lockfile
pnpm typecheck --core "<core-checkout>"
pnpm selftest --core "<core-checkout>"
pnpm build --core "<core-checkout>"
pnpm pack
```

`dist/` is ignored in a development tree but tracked: a pull request that changes
`src/` or a bundled dependency commits the rebuild (`git add -f dist`), so a release tag
installs without a build. `node scripts/check-dist.mjs --core "<core-checkout>" --release`
must pass: the committed `dist/` has exactly the built files and is byte-equal to a fresh
build against the release core (`RELEASE_CORE` in `ci.yml`, v0.60.0). CI runs it on every
pull request, branch and tag against that core. Against other core tags the bundles differ
by design, so those runs, and a run without `--release`, only prove the build works.
`node scripts/contract.selftest.mjs` (with `DODD_CORE_ROOT` and a built `dist/`) runs the
manifest through the core's pack host and runs both jobs against that core.

The archive includes the compiled provider, installer, CLI commands and module
manifests. The build bundles the internal Dodd dependencies from the supplied
checkout. The installed pack and its scheduler job do not need that checkout.

## JavaScript API

`@dodd/github` exports `createGithubReader({ cacheFile, warn? })`.
`read(owner)` uses a 60-second cache, `refresh(owner)` waits for fresh results,
and `cached(owner)` reads the current cache without spawning GitHub CLI processes.
Pass `null` to search all visible repositories. Partial results report an error
and preserve the last complete disk cache.

`@dodd/github/pr-drift` exports the pull request reconciliation helpers.

The optional `upstream-watch` job polls a workspace watchlist for changes in
GitHub repositories. It remains off by default. Existing workspaces keep
`modules.upstream-watch.config.watchlist`, the job ID, and the watch ledger.
For a manual run, set `DODD_CORE_ROOT` and `DODD_WORKSPACE_ROOT`, then run
`node dist/upstream-watch.mjs status` or `node dist/upstream-watch.mjs run`.

## Dashboard table contract

The compiled dashboard provider publishes a version 1 JSON table alongside each GitHub source. The package owns its columns, filters, group keys, ordering and cell text. Core mounts that data through shared primitives, which retain archive controls, keyboard navigation, safe links and responsive table behavior. The contract contains no React or dashboard imports, so the compiled provider can be installed outside the core checkout. A missing, malformed, unsafe or incomplete table is rejected by the host and shown as a source error.

### Row identity, decisions and the cache

- A row's key is `<owner>/<repo>#<number>`. Dodd's Inbound identity and archive entries use it, so it does not change between releases. A pull request that is both awaiting your review and yours is one row, the review row.
- A review request carries `decision: { kind: "review-request" }`, so a Dodd with the Inbound contract shows it in Review as well as Inbound. Your own pull requests and assigned issues are routine and appear in Inbound only. An older Dodd ignores the field.
- The pack owns `.dodd/cache/github-inbound.json` and writes only that file. Dodd owns the archive (`.dodd/inbound/archive.json`); the pack never reads or writes it. A cache saved by an earlier release is read as it is and its review rows are treated as decision requests; the next refresh rewrites it.
- Building and testing the pack needs a Dodd core checkout that has `@dodd/core-lib/inbound-contract`.

## Contributing and security

Contributions are welcome. Read the [contributing guide](https://github.com/Dodd-Zone/.github/blob/main/CONTRIBUTING.md)
first: pull requests go to `main`, small and with one purpose. Report security problems
privately, as described in the [security policy](https://github.com/Dodd-Zone/.github/blob/main/SECURITY.md),
not in a public issue. Everyone taking part follows the
[code of conduct](https://github.com/Dodd-Zone/.github/blob/main/CODE_OF_CONDUCT.md).

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Dodd contributors.
