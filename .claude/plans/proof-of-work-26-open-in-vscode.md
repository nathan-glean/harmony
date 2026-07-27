# Proof of work — #26 Open in VSCode

## What works now

A ticket that has a worktree now shows a **Code** button in its detail-modal header, beside `↗ PR`;
clicking it tells the backend to launch the worktree in your editor, and Settings has a new
**Editor → Editor command** field (default `code`, e.g. `cursor`, `zed`, or `code -n`). Tickets with
no worktree don't get the button, and if the configured editor isn't on your PATH you get an error
toast instead of silence.

## How to see it

Real app:

```bash
task tauri:dev            # or: cd app && npm run tauri dev
```

- Settings → **Editor** → *Editor command* (defaults to `code`; blank falls back to `code`).
- Board → open a ticket that has run a session → **Code** in the modal header → your editor opens on
  `~/.harmony/worktrees/<repo>/<branch>`.
- Open a Todo ticket that has never run: no **Code** button.

What I actually ran to produce the evidence below (no repo files were changed):

```bash
# 1. Rust unit tests for the new argv splitting
cargo test -p harmony-app editor -- --nocapture

# 2. Backend behaviour against the branch's real harmony-core (scratch crate, path dependency)
cargo test --test backend -- --nocapture --test-threads=1

# 3. The real production frontend bundle, driven in Chromium with a recording stand-in for the
#    Tauri IPC layer (so every invoke() the UI emits is captured verbatim)
cd app && npm run build && npx vite preview --port 4173
node drive.mjs                     # Playwright: screenshots + walkthrough.webm + ipc-calls.json
```

Scope note: the screenshots/video are the **real built frontend** (`app/dist`) with the Rust side
replaced by a recording stand-in — that is what proves the UI and the IPC contract. The Rust side is
evidenced separately by the test output below. I could not drive the packaged desktop app's window
non-interactively on this machine (its window would not raise, so synthetic clicks weren't safe), so
the two halves are proven separately rather than in one end-to-end click.

## Evidence

### Screenshots (all from the real bundle, `/Users/nathan/.harmony/proof/26`)

| File | Shows |
| --- | --- |
| `walkthrough.webm` | The whole flow end to end (Settings → change editor → Board → Code → no-worktree ticket → error toast) |
| `00-settings-panel.png` | The new **Editor** section in place in the Settings panel |
| `01-settings-editor-command-default.png` | *Editor command* pre-filled with `code` from `get_editor_command` |
| `02-settings-editor-command-cursor.png` | Same field set to `cursor` (persisted on blur) |
| `03-settings-blank-falls-back-to-code.png` | Blanking the field shows `code` again rather than an empty box |
| `04-ticket-modal-code-button.png` | Full modal for a ticket with a worktree — **Code** in the header |
| `05-modal-header-code-button.png` | Header close-up: `↗ PR`, `PR Open`, **Code** — same styling/spacing |
| `06-after-code-click-no-error.png` | Header right after clicking **Code** on the success path (no toast) |
| `07-no-code-button-without-worktree.png` | Header of a ticket with no primary worktree — no **Code** button |
| `07b-no-code-button-full-modal.png` | Same, whole modal |
| `08-error-toast-editor-not-on-path.png` | Error toast when the configured editor can't be spawned |

### What the UI emitted over IPC (`ipc-calls.json`, `ui-harness-run.log`)

```
• shot 00-settings-panel.png
• shot 01-settings-editor-command-default.png
• editor field default = "code"
• shot 02-settings-editor-command-cursor.png
• after blur: stub setting = "cursor"
• blank → field = "code", stub = ""
• shot 03-settings-blank-falls-back-to-code.png
• shot 04-ticket-modal-code-button.png
• shot 05-modal-header-code-button.png
• Code button count (has worktree) = 1
• Code button label = "Code"
• Code button title = "Open this ticket's worktree in your editor (set it in Settings)"
• IPC after clicking Code: [{"cmd":"open_in_editor","args":{"ticketId":26}}]
• toast visible after success = 0
• shot 06-after-code-click-no-error.png
• shot 07-no-code-button-without-worktree.png
• shot 07b-no-code-button-full-modal.png
• Code button count (no worktree) = 0
• shot 08-error-toast-editor-not-on-path.png
• toast text = "nvim-not-installed is not installed or not on your PATH"
```

The recorded editor-related commands:

```json
"happy_path": [
  { "cmd": "get_editor_command", "args": {} },
  { "cmd": "set_editor_command", "args": { "cmd": "cursor" } },
  { "cmd": "set_editor_command", "args": { "cmd": "" } },
  { "cmd": "open_in_editor",     "args": { "ticketId": 26 } }
],
"failure_path": [
  { "cmd": "open_in_editor",     "args": { "ticketId": 26 } }
],
"toast_text": "nvim-not-installed is not installed or not on your PATH"
```

The fixture the UI ran against deliberately gave the *second* ticket an **alternate** worktree row
and no primary one — the button stayed hidden, i.e. its condition matches
`primary_worktree_for_ticket`, not "any worktree row".

### Rust unit tests for the new argv splitting (`tests-editor-argv.txt`)

```
$ cargo test -p harmony-app editor -- --nocapture
     Running unittests src/lib.rs (target/debug/deps/harmony_app_lib-5eddf688c6357f17)

running 2 tests
test tests::editor_argv_rejects_a_blank_command ... ok
test tests::editor_argv_splits_program_from_flags ... ok

test result: ok. 2 passed; 0 failed; 0 ignored; 0 measured; 20 filtered out; finished in 0.00s
```

Full workspace suite is green too: `cargo test --workspace` → `42 passed; 0 failed` (harmony-core)
plus the 2 above; the 4 `tests/live.rs` cases stay ignored (they need `gh`/`acli` auth).

### Backend behaviour against the branch's real `harmony-core` (`backend-checks.txt`)

```
$ cargo test --test backend -- --nocapture --test-threads=1   # deps: harmony-core (path, unmodified)

running 5 tests
test editor_command_setting_round_trips_in_the_settings_table ... unset            -> None
after set cursor -> Some("cursor")
after set blank  -> Some("")  (lib.rs then falls back to "code")
ok
test login_shell_path_is_what_makes_code_resolvable ... `code` on /usr/bin:/bin          -> None
`code` on the login-shell PATH   -> Some("/opt/homebrew/bin/code")
ok
test primary_worktree_lookup_drives_the_button_and_the_command ... ticket with a primary worktree -> Some("/Users/nathan/.harmony/worktrees/harmony/harmony__local-26-open-in-vscode")
ticket with only an ALTERNATE worktree -> None   (button hidden)
ticket with no worktree at all -> None   (button hidden)
ok
test spawn_error_message_is_what_the_toast_shows ... toast text -> nvim-not-installed is not installed or not on your PATH
ok
test spawning_a_bare_command_name_passes_the_worktree_path_as_the_last_arg ... --- what the editor received ---
program: /var/folders/n3/1v6n30vs3m1fywqb4djd6mw80000gn/T/proof26-spawn-49464/bin/demo-editor
arg[1] : -n
arg[2] : /Users/nathan/.harmony/worktrees/harmony/harmony__local-26-open-in-vscode
argc   : 2
last arg is a dir : yes
last arg branch   : harmony/local-26-open-in-vscode

ok

test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.75s
```

Reading these five, in the order the click travels:

1. **Worktree lookup** — real SQLite through `Store`: a primary worktree resolves to its absolute
   path and branch; an alternate-only ticket and a worktree-less ticket both resolve to `None`, so
   neither the button nor the command has anything to open.
2. **Setting storage** — `editor_command` round-trips in the untyped `settings` table with no
   migration; unset reads as `None`, and a blank submission is stored as `""` (which `lib.rs` turns
   back into `code`).
3. **PATH resolution** — `code` is *not* on a bare `/usr/bin:/bin` (what a Finder-launched `.app`
   starts with) and *is* found at `/opt/homebrew/bin/code` via the login+interactive-shell PATH that
   `ensure_user_path` merges in at startup.
4. **Spawn shape** — running `Command::new("demo-editor").args(["-n"]).arg(<worktree>)` with stdio
   nulled (the shape `spawn_editor` uses, against a stand-in editor that logs its argv) shows the
   editor is resolved by bare name from PATH, the flag is preserved, and the **last** argument is the
   worktree directory — confirmed to be a directory on branch `harmony/local-26-open-in-vscode`.
5. **Error text** — the string the toast shows in `08-error-toast-editor-not-on-path.png` is exactly
   what `harmony_core::cmd_err::spawn_error` returns for `ErrorKind::NotFound`.

### Acceptance criteria

| Criterion | Evidence |
| --- | --- |
| Settings has an *Editor command* field, default `code`, in the `settings` table | `00`–`03`, `get_editor_command`/`set_editor_command` in `ipc-calls.json`, settings round-trip test |
| **Code** button in the modal header when the ticket has a worktree | `04`, `05`; `Code button count (has worktree) = 1` |
| Click spawns the configured editor with the worktree path | `open_in_editor {ticketId: 26}` in `ipc-calls.json` + spawn-shape test (`arg[2]` is the worktree dir) |
| Editor resolved against the user's real PATH | `login_shell_path_is_what_makes_code_resolvable` |
| Error toast on failure | `08-error-toast-editor-not-on-path.png`, `spawn_error_message_is_what_the_toast_shows` |
| No button without a worktree | `07`, `07b`; `Code button count (no worktree) = 0`; alternate-only lookup returns `None` |
| Button styling matches `↗ Jira` / `↗ PR` | `05-modal-header-code-button.png` (`.editor-open` gets the same `padding: 2px 8px; font-size: 12px`) |
| Flags allowed (`code -n`) | `editor_argv_splits_program_from_flags`, spawn-shape test preserved `-n` |
| Blank command doesn't spawn an empty program | `editor_argv_rejects_a_blank_command` |
