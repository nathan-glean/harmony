# Contributing to harmony

Bug reports, ideas and pull requests are all welcome. If you're filing an issue, the output of
`harmony doctor` (or a screenshot of the app's **Setup** view) says most of what's needed about your
environment.

Everything below is what you need to build and ship harmony itself. For installing and *using* it,
see the [README](README.md).

## Development

Toolchain is pinned in `.tool-versions` (Node, [go-task](https://taskfile.dev)); Rust stable.

First-time setup installs the git hooks (husky, from the root `package.json`) and the
frontend deps:

```sh
task setup                 # npm install at root (activates husky) + npm ci in app/
```

If you'd rather run it by hand: `npm install` at the repo root once, then
`cd app && npm install`.

```sh
task ci                    # fmt + clippy + tests + typecheck (what CI runs), one-shot
task tauri:dev             # run the app in dev mode
task tauri:build           # build the macOS bundle locally
```

`task --list` shows all tasks.

A **pre-commit hook** (`.husky/pre-commit`) runs the cheap checks locally so trivial slips
never reach CI: staged `.rs` files are checked with `cargo fmt --all --check` (fix with
`task fmt`, then re-stage) and staged `.ts`/`.tsx` files trigger `tsc --noEmit`. It's
check-only (never rewrites your files), skips cargo/tsc when nothing relevant is staged,
and leaves clippy + tests to CI.

CI runs the same five checks as **four independent, parallel jobs** — `rustfmt`, `clippy`,
`rust-test` (incl. the `docs/flow.md` drift guard), and `frontend` (tsc + vitest) — so
each signal reports on its own instead of waiting behind the others.

> `docs/flow.md` is **generated** from the state machine in `core/src/flow.rs` — never hand-edit it;
> the drift guard in CI will fail. Regenerate it with `task flow:doc`.

## Releasing

CI (`.github/workflows/ci.yml`) runs those four parallel jobs on every push/PR.

**Releases are cut daily, batched.** `.github/workflows/auto-release.yml` runs on a daily schedule
(09:00 UTC) and, **only if anything merged to `main` since the last release**, bumps the patch version
in lockstep (via `scripts/bump-version.mjs`), commits `Release vX.Y.Z` + tags it on `main`, then calls
`release.yml` to build + publish the GitHub Release (`.dmg` + signed updater artifacts). Installed apps
pick it up via in-app auto-update on next launch. If nothing merged that day, it skips — so users
update **at most once a day**, not once per merge. Need it out sooner? Use the workflow's **Run
workflow** button, or `task release` (below).

> "Anything merged since the last release" = `git rev-list <last v* tag>..main` is non-empty. Version
> bumps commit straight to `main` (it isn't branch-protected). It calls `release.yml` directly rather
> than via the tag push because a tag pushed by `GITHUB_TOKEN` can't trigger a tag `on: push` workflow.

**Manual release** (a deliberate `minor`/`major`, or to release right now from a machine): `task
release -- <patch|minor|major|X.Y.Z>`. Run it from a **clean `main` in sync with origin**, with an
authenticated `gh`; it bumps every version spot on a `release-vX.Y.Z` branch, opens+merges a PR
(admin-merge, retrying while GitHub computes mergeability), fast-forwards `main`, and pushes the tag.
Both paths share `scripts/bump-version.mjs` so they can't drift. A `workflow_dispatch` on `release.yml`
builds without publishing — a dry run.

### Auto-update signing

The updater artifacts are signed with a **minisign** key so clients can verify updates (independent of
Apple codesigning — this works for the unsigned app). The **public** key lives in `tauri.conf.json`
(`plugins.updater.pubkey`); the **private** key + its password are the `TAURI_SIGNING_PRIVATE_KEY` /
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` GitHub secrets, passed to `tauri-action`. Rotating the key means
regenerating the pair (`tauri signer generate`), updating both the secret and the committed pubkey —
they must match or clients reject updates. Because `createUpdaterArtifacts` is on, a **local**
`task tauri:build` (bundling) now needs `TAURI_SIGNING_PRIVATE_KEY` in the environment; `task
tauri:dev` doesn't.

The DMG is unsigned by **Apple**; to ship a notarized, double-click-installable build later, add a
`bundle.macOS` signing block to `tauri.conf.json` and the Apple signing secrets to the release
workflow.

## Layout

| Path | What lives there |
| --- | --- |
| `core/` | `harmony-core`: the engine (SQLite store, git worktrees, hook server, PTY session manager, the flow state machine) plus the `harmony` CLI |
| `app/src-tauri/` | the Tauri 2 backend — commands, PTY↔event bridge, background pollers |
| `app/src/` | the React frontend (single global `styles.css`, no router, no state library) |
| `docs/flow.md` | generated state-machine reference |
| `DESIGN.md`, `BACKLOG.md` | design decisions and the open work list |
