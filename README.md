<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.svg">
  <img src="docs/assets/banner-light.svg" width="100%" alt="Dōdd GitHub pack: review requests, your pull requests and assigned issues in Inbound and Today. Install with dodd packs install github.">
</picture>

<p>
  <a href="https://github.com/Dodd-Zone/dodd"><b>Dōdd core</b></a> ·
  <a href="#install"><b>Install</b></a> ·
  <a href="https://github.com/Dodd-Zone/dodd/blob/main/docs/modules-and-packs.md"><b>Docs</b></a> ·
  <a href="https://github.com/Dodd-Zone/dodd-pack-github/tags"><b>Releases</b></a> ·
  <a href="CHANGELOG.md"><b>Changelog</b></a> ·
  <a href="https://dodd.zone"><b>Website</b></a>
</p>

<a href="https://github.com/Dodd-Zone/dodd-pack-github/actions/workflows/ci.yml"><img alt="CI status" src="https://img.shields.io/github/actions/workflow/status/Dodd-Zone/dodd-pack-github/ci.yml?branch=main&style=flat-square&label=ci"></a>
<a href="https://github.com/Dodd-Zone/dodd-pack-github/tags"><img alt="Latest release tag" src="https://img.shields.io/github/v/tag/Dodd-Zone/dodd-pack-github?sort=semver&style=flat-square&label=release"></a>
<a href="dodd.pack.yaml"><img alt="Supports Dōdd core 0.60 and 0.61" src="https://img.shields.io/badge/core-%3E%3D0.60%20%3C0.62-5f6b69?style=flat-square"></a><!-- core range = host.core in dodd.pack.yaml: update this badge with the range -->
<a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/github/license/Dodd-Zone/dodd-pack-github?style=flat-square"></a>

<br><br>

<img src="docs/assets/screens/inbound.jpg" width="100%" alt="The Inbound page's GitHub tab with sample data: review requests, your own pull requests and assigned issues grouped by repository, with CI state, review state, age and an Archive in Dōdd button on each row.">

<sub>Inbound › GitHub, with sample data.</sub>

</div>

An optional pack for [Dōdd](https://github.com/Dodd-Zone/dodd). It adds GitHub review requests,
your authored pull requests and assigned issues to Dōdd: the GitHub Inbound tab and the Today review
summary. Its optional PR drift job flags linked pull requests that have merged or closed. It reads
GitHub through the `gh` CLI.

**Contents:** [What you get](#what-you-get) · [Install](#install) · [How it plugs in](#how-it-plugs-in) ·
[Reference](#reference) · [Development](#build-and-test-from-source) · [Contributing](#contributing-and-security)

## What you get

<table>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/inbox.svg" width="40" alt=""><br>
<b>One Inbound tab</b><br>
<sub>Review requests, your pull requests and assigned issues, grouped by repository, with CI and review state.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/eye.svg" width="40" alt=""><br>
<b>Reviews as decisions</b><br>
<sub>A review request addressed to you also shows in Review and in the Today attention row.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/pr.svg" width="40" alt=""><br>
<b>PR drift on tasks</b><br>
<sub>The <code>task-pr-drift</code> job (off by default) flags linked pull requests that merged or closed.</sub>
</td>
</tr>
<tr>
<td width="33%" valign="top">
<img src="docs/assets/icons/clock.svg" width="40" alt=""><br>
<b>Upstream watch</b><br>
<sub>The <code>upstream-watch</code> job (off by default) polls a watchlist of GitHub repositories.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/pulse.svg" width="40" alt=""><br>
<b>Honest failures</b><br>
<sub>When GitHub cannot be read, the source says so in one sentence: never an empty list that looks like zero.</sub>
</td>
<td width="33%" valign="top">
<img src="docs/assets/icons/lock.svg" width="40" alt=""><br>
<b>Runs from <code>dist/</code></b><br>
<sub>A release tag carries the built pack, so it installs and runs with Node alone.</sub>
</td>
</tr>
</table>

## Install

> [!IMPORTANT]
> You need Node.js 24 or newer, a Dōdd core in `>=0.60.0 <0.62.0` (`host.core` in
> [`dodd.pack.yaml`](dodd.pack.yaml)) and the GitHub CLI. Run `gh auth login` for live results.

Pick it when `setup` offers the catalog packs (`--packs github`), or add it later. With the dashboard
stopped:

```bash
dodd packs install github         # shows what it would install; changes nothing
dodd packs install github --yes   # installs its newest release that fits the core
```

Add the line it prints to `moduleRoots` in the workspace's `dodd.config.yaml`
(`- ../packages/dodd-pack-github/modules`), then `dodd start` and open `/inbound?tab=github`.
`dodd update` keeps the pack on its newest release that fits the core.

<details>
<summary><b>Install a built release by hand</b></summary>

<br>

Unpack the release archive into a persistent directory such as `<org>/packages/dodd-pack-github`,
or clone `https://github.com/Dodd-Zone/dodd-pack-github.git` and check out the release tag
(`v0.3.1`): the tag carries the built `dist/`. Keep `dist`, `modules` and `dodd.pack.yaml` together.
From the pack directory, run:

```sh
node dist/install.mjs --workspace "<workspace>" --dry-run
node dist/install.mjs --workspace "<workspace>"
```

Restart the dashboard and open `/inbound?tab=github`. The built pack runs with Node directly and
carries its JavaScript dependencies. The installer preserves module settings, job overrides and YAML
comments and can be run again.

</details>

> [!NOTE]
> The GitHub module and `task-pr-drift` job retain their existing IDs. View or change the job's
> enabled state and schedule in System > Jobs. To disable the whole pack, remove its `modules` entry
> from the workspace's `moduleRoots` and restart. Saved task links and review archive entries stay
> in the workspace.

## How it plugs in

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/pack-dark.png">
  <img src="docs/assets/pack-light.png" width="100%" alt="GitHub pack: dodd packs install github --yes, the core's gate, then each contribution and where it shows: github-provider (provider) → Inbound GitHub tab and the Today review row; reviews (page) → Review queue page; task-pr-drift (job, off by default) → questions on linked tasks; upstream-watch (job, off by default) → watchlist reports.">
</picture>

`dodd.pack.yaml` is a `dodd.pack/1` contract with three modules (`github`, `github-reviews`,
`upstream-watch`) and four contributions: the `github-provider` provider (`dist/`), the `reviews`
page, and the `task-pr-drift` and `upstream-watch` jobs. The Inbound source and the Today attention
row load with the `github` module. The provider and the PR-drift job are bundled with the core code
they use; the `upstream-watch` job loads four core files by path (`x-core-internals`).

## Reference

<details>
<summary><b>Refresh the standalone review page</b></summary>

<br>

The optional `github-reviews` module uses a read-only snapshot. Run the following from the installed
pack directory:

```sh
node dist/refresh.mjs --workspace "<workspace>" --owner "<github-owner>"
```

Omit `--owner` to use `DODD_GH_OWNER` or search all visible repositories. A partial refresh exits
with status 1 and preserves the last complete cache. The page uses the dashboard's dark colours, says
in one sentence what could not be read, and keeps the `gh` message in a Details fold. An unread
source reads "Review requests could not be checked", never zero.

</details>

<details>
<summary><b>JavaScript API</b></summary>

<br>

`@dodd/github` exports `createGithubReader({ cacheFile, warn? })`. `read(owner)` uses a 60-second
cache, `refresh(owner)` waits for fresh results, and `cached(owner)` reads the current cache without
spawning GitHub CLI processes. Pass `null` to search all visible repositories. Partial results
report an error and preserve the last complete disk cache.

`@dodd/github/pr-drift` exports the pull request reconciliation helpers.

The optional `upstream-watch` job polls a workspace watchlist for changes in GitHub repositories.
It remains off by default. Existing workspaces keep `modules.upstream-watch.config.watchlist`, the
job ID, and the watch ledger. For a manual run, set `DODD_CORE_ROOT` and `DODD_WORKSPACE_ROOT`, then
run `node dist/upstream-watch.mjs status` or `node dist/upstream-watch.mjs run`.

</details>

<details>
<summary><b>Dashboard table contract</b></summary>

<br>

The compiled dashboard provider publishes a version 1 JSON table alongside each GitHub source. The
package owns its columns, filters, group keys, ordering and cell text. Core mounts that data through
shared primitives, which retain archive controls, keyboard navigation, safe links and responsive
table behavior. The contract contains no React or dashboard imports, so the compiled provider can be
installed outside the core checkout. A missing, malformed, unsafe or incomplete table is rejected by
the host and shown as a source error.

**Row identity, decisions and the cache**

- A row's key is `<owner>/<repo>#<number>`. Dōdd's Inbound identity and archive entries use it, so
  it does not change between releases. A pull request that is both awaiting your review and yours is
  one row, the review row.
- A review request carries `decision: { kind: "review-request" }`, so a Dōdd with the Inbound
  contract shows it in Review as well as Inbound. Your own pull requests and assigned issues are
  routine and appear in Inbound only. An older Dōdd ignores the field.
- The pack owns `.dodd/cache/github-inbound.json` and writes only that file. Dōdd owns the archive
  (`.dodd/inbound/archive.json`); the pack never reads or writes it. A cache saved by an earlier
  release is read as it is and its review rows are treated as decision requests; the next refresh
  rewrites it.
- Building and testing the pack needs a Dōdd core checkout that has `@dodd/core-lib/inbound-contract`.

</details>

## Build and test from source

<details>
<summary><b>Build, test and release</b></summary>

<br>

Use a compatible Dōdd core source checkout with its dependencies already installed. Build against
the core revision the pack will support.

```sh
pnpm install --frozen-lockfile
pnpm typecheck --core "<core-checkout>"
pnpm selftest --core "<core-checkout>"
pnpm build --core "<core-checkout>"
pnpm pack
```

`dist/` is ignored in a development tree but tracked: a pull request that changes `src/` or a bundled
dependency commits the rebuild (`git add -f dist`), so a release tag installs without a build.
`node scripts/check-dist.mjs --core "<core-checkout>" --release` must pass: the committed `dist/` has
exactly the built files and is byte-equal to a fresh build against the release core (`RELEASE_CORE`
in `ci.yml`, v0.60.0). CI runs it on every pull request, branch and tag against that core. Against
other core tags the bundles differ by design, so those runs, and a run without `--release`, only
prove the build works. `node scripts/contract.selftest.mjs` (with `DODD_CORE_ROOT` and a built `dist/`) runs
the manifest through the core's pack host and runs both jobs against that core.

The archive includes the compiled provider, installer, CLI commands and module manifests. The build
bundles the internal Dōdd dependencies from the supplied checkout. The installed pack and its
scheduler job do not need that checkout. The images in this README are built from
[docs/assets/src](docs/assets/src/README.md).

</details>

## Contributing and security

Contributions are welcome. Read the [contributing guide](https://github.com/Dodd-Zone/.github/blob/main/CONTRIBUTING.md)
first: pull requests go to `stage`, small and with one purpose. Report security problems
privately, as described in the [security policy](https://github.com/Dodd-Zone/.github/blob/main/SECURITY.md),
not in a public issue. Everyone taking part follows the
[code of conduct](https://github.com/Dodd-Zone/.github/blob/main/CODE_OF_CONDUCT.md).
Questions and bugs go to [issues](https://github.com/Dodd-Zone/dodd-pack-github/issues).

## Release rehearsal

CI always tests released core v0.60.0 and v0.61.0. The optional manual
`core-ref` adds a test leg. A release caller supplies the exact reviewed
candidate SHA. Only v0.60.0 builds the byte comparison baseline. One Linux
Node 24 job exports the SHA-256 of the sorted fresh bundle inventory through
the [matrix output](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#jobsjob_idoutputs).
Every leg runs the existing pack contract against its own core. The current
range excludes 0.62.0. A failing candidate needs a compatibility review and
the matching manifest and test changes before release.

[The pilot caller](docs/fixtures/pack-release.yml) is inactive. After review,
replace every `CORE_COMMIT` with the candidate SHA containing the producer
and each `WORKFLOW_COMMIT` with the reviewed organization workflow SHA.
Stage the rendered file in `.github/workflows/pack-release.yml` for a
separately authorized dry run. Leave the placeholder fixture in docs.
Manual dispatch has read-only permissions and publishes nothing. The
[reusable calls](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows)
receive no secrets. Ordinary CI retains its existing denylist checks.

Run `node scripts/pack-release.selftest.mjs` after installing development
dependencies. The synthetic build checks stale and obsolete committed files.
The real build, hosted matrix and release remain separate checks.

## License

MIT. See [LICENSE](LICENSE). Copyright (c) 2026 Dodd contributors.

<div align="center">
<br>
<sub><a href="https://dodd.zone">dodd.zone</a> · A pack for the <a href="https://github.com/Dodd-Zone/dodd">Dōdd core</a> · MIT licensed</sub>
</div>
