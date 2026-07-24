# Proof of work — Itemized consequence checklist for destructive actions

## What works now
Harmony's three destructive confirmations (remove repo, delete worktree, delete ticket) now show a
scannable, color-toned checklist instead of a plain native OS dialog — red `✕` lines for what gets
destroyed and green `✓` lines for what survives — with the uncommitted-changes warning folded in as
a single `✕ Discards N uncommitted change(s)` line, so there is one dialog per action instead of a
two-step confirm.

## How to see it
- **Component behavior (real, automated):**
  - `cd app && npx vitest run src/components/ConfirmChecklist.test.tsx` — the new modal's tests.
  - `cd app && npx vitest run` — the full frontend suite.
  - `cd app && npx tsc --noEmit` — frontend typecheck.
  - `cargo check -p harmony-app` (with `~/.cargo/bin` on PATH) — the new `worktree_uncommitted_count`
    / `ticket_uncommitted_count` Tauri commands compile and register.
- **Visual:** the screenshots below render the exact markup the component emits
  (`app/src/components/ConfirmChecklist.tsx`) styled with the verbatim `.confirm-*`, `.modal`, and
  Tokyo Night palette rules from `app/src/styles.css`.

## Evidence

### Screenshots (in this directory)
- `01-remove-repo.png` — Remove-repo checklist: `✕ Removes the repo from harmony` / `✓ Keeps your files on disk`.
- `02-worktree-clean.png` — Clean worktree: remove + forget (red) and keep-branch (green), **no** dirty line.
- `03-worktree-dirty.png` — Dirty worktree: single dialog including `✕ Discards 3 uncommitted changes` (no second confirm).
- `04-ticket-full.png` — Ticket with open PR + Jira + dirty: worktree/dirty/PR-close/forget cut lines, keep-local-branch and keep-Jira lines.
- `05-ticket-stacked-above-detail.png` — the confirm modal (`z-index: 100`) stacked above a ticket-detail modal (`z-index: 50`), which stays open beneath it.

Each cut line shows a red (`#f7768e`) `✕`; each keep line shows a green (`#9ece6a`) `✓`; the confirm
button is danger-styled and Cancel comes first.

### Frontend component test — `npx vitest run src/components/ConfirmChecklist.test.tsx`
```
 RUN  v2.1.9 /Users/nathan/.harmony/worktrees/harmony/harmony__local-25-itemized-consequence-checklist-for-destr/app

 ✓ src/components/ConfirmChecklist.test.tsx (7 tests) 77ms

 Test Files  1 passed (1)
      Tests  7 passed (7)
   Start at  18:13:21
   Duration  577ms (transform 20ms, setup 0ms, collect 52ms, tests 77ms, environment 233ms, prepare 26ms)
```
The 7 tests verify: items render with the matching `confirm-cut`/`confirm-keep` class and `✕`/`✓`
glyph; the title and per-action confirm label show; **Cancel is focused on open** (so Enter doesn't
confirm); the dirty line appears only when supplied; Esc cancels; the imperative `confirmChecklist()`
resolves `false` on Cancel and `true` only on the danger button, then tears the modal down.

### Full frontend suite — `npx vitest run`
```
 RUN  v2.1.9 /Users/nathan/.harmony/worktrees/harmony/harmony__local-25-itemized-consequence-checklist-for-destr/app

 ✓ src/types.test.ts (5 tests) 2ms
 ✓ src/components/QuestionCard.test.tsx (7 tests) 29ms
 ✓ src/styles.test.ts (1 test) 1ms
 ✓ src/components/ConfirmChecklist.test.tsx (7 tests) 75ms
 ✓ src/lib/terminalScroll.test.ts (6 tests) 1ms

 Test Files  5 passed (5)
      Tests  26 passed (26)
   Start at  18:13:26
   Duration  1.03s (transform 40ms, setup 0ms, collect 122ms, tests 108ms, environment 459ms, prepare 100ms)
```

### Frontend typecheck — `npx tsc --noEmit`
```
typecheck exit: 0
```
(No output; clean exit.)

### Backend compile — `cargo check -p harmony-app`
```
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 0.20s
```
Confirms the two new `#[tauri::command]`s (`worktree_uncommitted_count`, `ticket_uncommitted_count`
in `app/src-tauri/src/lib.rs`) compile and are registered in the `invoke_handler` list.

### Delete behavior unchanged; single dialog confirmed
The backend delete paths (`delete_worktree`, `delete_ticket`, `delete_repo`) are untouched — only the
confirmation UI changed. The frontend now pre-checks the uncommitted count and invokes the delete
with `force = n > 0` in one step (`app/src/App.tsx`), replacing the old two-step `withDirtyConfirm`
native confirm for these paths. `withDirtyConfirm` and the `confirm` import are retained only for the
unrelated Done/cleanup transition (`App.tsx:511`), per scope:
```
$ grep -n "withDirtyConfirm\|import { confirm" app/src/App.tsx
4:import { confirm } from "@tauri-apps/plugin-dialog";
219:  const withDirtyConfirm = async (
506:  // The frontend only relays the request and re-renders. `withDirtyConfirm` handles the
511:        await withDirtyConfirm(
```
