# Proof of work — Onboarding / README

Branch: `harmony/local-27-onboarding-readme`
Media: `/Users/nathan/.harmony/proof/27/`

## What works now

A brand-new harmony install now explains itself: the app opens on a **Setup** view that probes
every prerequisite (`claude`, `gh` + auth, `git`, a usable repo, plus optional Jira / hook port /
proof capture) and prints the exact command that fixes each failure, the Board no longer shows five
empty columns with no explanation, and `harmony doctor` prints the same checklist in a terminal.
Registering a folder that isn't a git repo with an `origin` remote is now rejected with a sentence
that says why, and a missing Claude Code produces "claude is not installed or not on your PATH"
instead of a raw PTY error. The README, `CONTRIBUTING.md` and an MIT `LICENSE` are in place and
render correctly.

## How to see it

Everything below was run on this branch on macOS 26 (Apple Silicon). No command touched the real
`~/.harmony/harmony.db`: every CLI invocation passed an explicit `--db <scratch>` and every GUI
instance ran with `HOME=<scratch>`, so the app opened `<scratch>/.harmony/harmony.db`.

```sh
# 1. checks + tests
task ci                                     # rustfmt, clippy, cargo test, tsc, vitest

# 2. the CLI checklist (scratch profile, so it reports a fresh machine)
cargo build --workspace
./target/debug/harmony --db /tmp/fresh/harmony.db doctor

# 3. repo validation
./target/debug/harmony --db /tmp/fresh/harmony.db repo add demo /path/to/not-a-repo

# 4. the friendly missing-claude error on the interactive path
env PATH=/opt/homebrew/bin:/usr/bin:/bin ./target/debug/harmony --db /tmp/fresh/harmony.db start 1 --port 8799

# 5. the app itself, on a genuinely fresh profile
cd app && npm run tauri build -- --bundles app
env HOME=/tmp/fresh-home \
  ../target/release/bundle/macos/harmony.app/Contents/MacOS/harmony-app
```

The GUI screenshots are the **bundled release app** (`tauri build --bundles app`), i.e. the same
binary a DMG ships, driven with real keyboard input and captured with `screencapture`. Note that a
plain `cargo build --release` of `harmony-app` still resolves the frontend from the dev server URL,
so it must be built through `tauri build` to exercise the shipped UI.

## Evidence

### 1. First launch lands on Setup, not an empty Board

`01-first-launch-lands-on-setup.png` — pristine profile (no `harmony.db` at all). The app opens on
**Setup** with a dot on the nav button, `✓ / ✗ / ○` per row, a copy-pasteable fix where one exists,
per-row **Re-check**, **Choose folder…** on the repo row, and the optional rows rendered but never
blocking. On this machine `claude`, `git` and `npx` pass; `gh` is installed but the scratch profile
has no credentials, and there are no repos yet — so two required rows fail.

The Setup view's own probe results are backed by the same module the CLI uses, verbatim from a
fresh profile (`doctor-fresh-profile.txt`):

```
$ harmony --db <fresh-profile>/harmony.db doctor

Required
  ✓ Claude Code               2.1.220 (Claude Code) — harmony signs in with your own Claude Code login (it stores no API key); you'll be prompted in the terminal on your first session if you aren't logged in.
  ✗ GitHub CLI                gh is installed but not authenticated
                                $ gh auth login
                                https://cli.github.com/
  ✓ git                       git version 2.50.1 (Apple Git-155)
  ✗ A repository to work in   no repositories registered — add the folder of a git repo with an `origin` remote

Optional
  ○ Jira (optional)           acli is installed but not logged in — run this in a terminal (it opens a browser; no API key, no app registration)
                                $ acli jira auth login
  ○ Hook server port          port 8787 is in use by something else — Claude's hooks can't reach harmony, so live session tracking and the autonomy loop will silently degrade. Quit whatever holds it (`lsof -nP -iTCP:8787`) and restart harmony.
                                $ lsof -nP -iTCP:8787
  ✓ Proof capture (optional)  npx 11.13.0 — Playwright's browser downloads once, on the first proof run

2 required check(s) failed — harmony can't run a ticket end to end until they pass.
[exit code: 1]
```

`harmony doctor` exits non-zero while a required check fails, so it also works as a script guard.

### 2. Board empty states, banner and nav dot

- `02-board-finish-setup-empty-state.png` — leaving Setup for the Board (keyboard: Tab, Return) on
  that same profile: the `.setup-banner` appears ("harmony isn't fully set up yet — …" + **Open
  Setup** + **Dismiss**), the Setup nav dot stays, and the Board renders **"Finish setup to get
  started"** over the empty columns instead of five bare `0`s.
- `03-relaunch-lands-on-board-not-setup.png` — the app was quit and **relaunched on the same
  profile**: it now lands on the Board (dot and banner still there), i.e. Setup hijacks only the
  first launch. The persisted flag was written by that first navigation away from Setup:

  ```
  # right after first launch, still on Setup:
  $ sqlite3 <fresh-profile>/harmony.db "SELECT key,value FROM settings;"
  (no rows)
  # after navigating Setup -> Board once:
  $ sqlite3 <fresh-profile>/harmony.db "SELECT key,value FROM settings;"
  setup_dismissed|on
  ```

- `04-board-no-tickets-yet.png` — a profile where every required check passes (one valid demo repo
  registered, `gh` authenticated): launch goes straight to the **Board**, no banner, no nav dot, and
  the empty state is the other variant — **"No tickets yet"**, the two ways tickets arrive, the
  Todo → In Progress → review → PR → Done sentence, and both **+ New ticket** / **Connect Jira**
  buttons.
- `05-setup-all-required-pass.png` — the Setup view on that ready profile: all four required rows
  `✓` (`authenticated as nathan-glean (github.com)`, `1 repository registered — demo-app`), the
  per-row **Re-check** buttons correctly hidden on passing rows, `Choose folder…` still offered.

`walkthrough.mp4` (26s, H.264) is the same first-run profile end to end: opens on Setup → Board with
the banner and "Finish setup" card → back to Setup → **Re-check all**.

### 3. Re-check works, and the probes are never polled

This pair is the constraint "never poll the probes" made visible. With the app sitting on Setup and
the repo row failing, the missing repo was registered from a *second* process:

```
$ ./target/debug/harmony --db <profile>/harmony.db repo add demo-app /tmp/harmony-demo/demo-app
added repo #1: demo-app
```

- `06-repo-added-externally-checks-not-polled.png` — **8 seconds later** (≈5 cycles of the 1.5s
  board poll) the repo row is still `✗ no repositories registered`: `preflight()` is not in the poll.
- `07-recheck-flips-the-repo-row.png` — pressing **Re-check all** flips it to
  `✓ 1 repository registered — demo-app`, and the Setup nav dot disappears because nothing required
  fails any more.

### 4. `add_repo` validation (both entry points share it)

`repo-validation.txt`, verbatim:

```
$ harmony repo add demo /tmp/harmony-demo/not-a-repo
Error: not a git repository: /tmp/harmony-demo/not-a-repo — choose the folder that contains .git
[exit 1]

$ harmony repo add demo /tmp/harmony-demo/no-origin
Error: /tmp/harmony-demo/no-origin has no `origin` remote — harmony opens PRs with `gh`, which needs one
[exit 1]

$ harmony repo add demo /tmp/harmony-demo/nowhere
Error: not a directory: /tmp/harmony-demo/nowhere
[exit 1]

$ harmony repo add demo-app /tmp/harmony-demo/demo-app
added repo #1: demo-app
[exit 0]
```

A repo that was valid when registered and *later* lost its `origin` is warned about, never removed,
and does not block (`doctor-degraded-repo.txt`):

```
$ harmony --db warn.db repo add stale-app /tmp/harmony-demo/stale-app   # valid at registration
added repo #2: stale-app

$ git -C /tmp/harmony-demo/stale-app remote remove origin                # the repo changes under harmony

$ harmony --db warn.db doctor
...
  ○ A repository to work in   1 of 2 usable; the rest need attention:
                                stale-app: …/stale-app has no `origin` remote — harmony opens PRs with `gh`, which needs one
...
All required checks passed.
[exit 0 — a broken-but-not-removed repo is a warning, not a block]
```

### 5. Missing `claude` no longer leaks a PTY error

`claude-missing.txt`, verbatim — `claude` shadowed off PATH, then both the checklist and a real
interactive session start:

```
# `claude` deliberately shadowed off PATH for this shell:
$ export PATH=/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin
$ command -v claude || echo "claude: not found"
claude: not found

$ harmony doctor

Required
  ✗ Claude Code               claude is not installed or not on your PATH
                                https://docs.claude.com/en/docs/claude-code/setup
  ✗ GitHub CLI                gh is installed but not authenticated
                                $ gh auth login
                                https://cli.github.com/
  ✓ git                       git version 2.50.1 (Apple Git-155)
  ✓ A repository to work in   1 repository registered — demo-app
...
2 required check(s) failed — harmony can't run a ticket end to end until they pass.
[exit 1]

# The interactive session path: harmony start -> session.rs:spawn_claude_with_env -> portable-pty.
# (--port 8799 because the real harmony app already holds the default hook port on this machine.)
$ harmony start 1 --port 8799
[harmony] hook server on http://127.0.0.1:8799
Error: claude is not installed or not on your PATH
[exit 1]
```

The `ensure_on_path` guard fires before `spawn_command`, so the interactive path now says what the
headless one says. (The "before" behaviour — portable-pty's opaque `os error 2` — is from reading
the diff; I did not rebuild the pre-change binary to reproduce it.)

### 6. Hook-port check reports the startup bind, not a probe

The machine already had a harmony instance holding `127.0.0.1:8787`, which is exactly the case the
spec calls out. The scratch app's own stderr (`hook-port-startup-log.txt`):

```
# harmony.app stderr, launched on a machine where port 8787 was already taken:
$ HOME=<scratch> harmony.app/Contents/MacOS/harmony-app
[hooks] port 8787 unavailable: Address already in use (os error 48)
```

and the Setup row in every screenshot reads `○ Hook server port — port 8787 is in use by something
else — Claude's hooks can't reach harmony, so live session tracking and the autonomy loop will
silently degrade`, with `lsof -nP -iTCP:8787` as the fix. It stays a warning and blocks nothing.
Because the port was busy for the whole session, the `HookPort::Held` (`✓ listening`) branch was
**not** observed; the CLI's real bind probe was exercised and reported the same conflict.

### 7. Docs

- `08-readme-rendered-top.png` / `09-readme-rendered-full.png` — `README.md` rendered through
  GitHub's own markdown API (`gh api /markdown -f mode=gfm`) and screenshotted headless. The hero
  screenshot and the board-flow GIF both load, all tables render, and the file contains no real
  ticket, repo or Jira data — the committed `docs/img/board.png` is generic demo tickets
  (`local #1 … local #7`) on a scratch profile, and it already shows the new **Setup** nav button.
- Every relative link in the README resolves on disk:

  ```
  OK       BACKLOG.md
  OK       CONTRIBUTING.md
  OK       DESIGN.md
  OK       LICENSE
  OK       docs/flow.md
  OK       docs/img/board-flow.gif
  OK       docs/img/board.png
  OK       docs/img/walkthrough.mp4
  ANCHOR   #autonomy-settings
  ```

  (`../../releases/latest` is a GitHub-relative link and only resolves on github.com, as intended.)
- Licence:

  ```
  $ head -3 LICENSE
  MIT License

  Copyright (c) 2026 Genio

  $ grep -rn '^license' Cargo.toml core/Cargo.toml app/src-tauri/Cargo.toml; grep -n '"license"' app/package.json
  Cargo.toml:7:license = "MIT"
  core/Cargo.toml:5:license.workspace = true
  app/src-tauri/Cargo.toml:5:license.workspace = true
  5:  "license": "MIT",
  ```

### 8. Checks and tests — `task ci` green

Full log in `task-ci.txt`. Steps and results:

```
task: [fmt:check] cargo fmt --all --check
task: [lint] cargo clippy --workspace --all-targets -- -D warnings
task: [test] cargo test --workspace
task: [app:typecheck] npx tsc --noEmit
task: [app:test] npm test
```

```
test preflight::tests::blocks_only_on_failing_required_checks ... ok
test preflight::tests::parses_current_gh_auth_status ... ok
test preflight::tests::parses_legacy_and_enterprise_gh_auth_status ... ok
test preflight::tests::rejects_not_logged_in_gh_auth_status ... ok
test preflight::tests::on_path_finds_a_real_binary_and_misses_a_fake_one ... ok
test preflight::tests::version_line_takes_the_first_real_line ... ok
test preflight::tests::validate_repo_rejects_a_missing_path ... ok
test preflight::tests::validate_repo_rejects_a_plain_directory ... ok
test preflight::tests::validate_repo_rejects_a_repo_without_origin ... ok
test preflight::tests::validate_repo_accepts_a_repo_with_origin ... ok
```

```
test result: ok. 20 passed; ...    # harmony_app_lib unit tests
test result: ok. 135 passed; ...   # harmony_core unit tests (includes the 10 preflight tests above)
test result: ok. 67 passed; ...    # tests/flow.rs
test result: ok. 1 passed; ...     # tests/flow_doc.rs — the docs/flow.md drift guard
test result: ok. 42 passed; ...    # tests/integration.rs
test result: ok. 0 passed; 0 failed; 4 ignored; ...   # tests/live.rs (network, ignored by design)
```

Frontend (`setup-component-tests.txt`, `npx vitest run src/components/Setup.test.tsx`):

```
 ✓ src/components/Setup.test.tsx > Setup checklist > renders a row per check, split into required and optional
 ✓ src/components/Setup.test.tsx > Setup checklist > shows the fix command and docs link for a failing check
 ✓ src/components/Setup.test.tsx > Setup checklist > offers Re-check only on rows that aren't passing
 ✓ src/components/Setup.test.tsx > Setup checklist > re-runs preflight from the global Re-check
 ✓ src/components/Setup.test.tsx > Setup checklist > re-runs preflight from a row's Re-check
 ✓ src/components/Setup.test.tsx > Setup checklist > adds the picked folder as a repo
 ✓ src/components/Setup.test.tsx > Setup checklist > installs acli from the Jira row when it's missing
 ✓ src/components/Setup.test.tsx > Setup checklist > doesn't offer the install button once acli is present
 ✓ src/components/Setup.test.tsx > Setup checklist > shows a loading placeholder before the first result arrives

 Test Files  1 passed (1)
      Tests  9 passed (9)
```

Whole-suite totals from the same run: **265 Rust tests** and **28 frontend tests** pass, with the 4
live network tests ignored as designed.

## Not covered by this run

- **Jira connect end to end.** The `✓ connected to <site>.atlassian.net` state is real
  (`doctor-ready.txt`, from the machine's own `acli` login — the site is redacted in the pasted
  output because this is a public repo); the browser login and the Homebrew install button were not
  driven live. The install button's presence/absence logic is covered by the two Jira component
  tests above.
- **The native folder picker and the Copy buttons** were not clicked (a macOS file dialog and the
  clipboard aren't scriptable here); `Choose folder…` → `add_repo` is covered by the component test
  plus the CLI validation output in §4.
- **`○ Hook server port` never showed `✓`** on this machine — see §6.
- **`gh repo edit --description`** was deliberately not run: it is a live change to a public remote
  and the spec requires confirming the wording first. `gh repo view --json description` still
  returns `""`.
