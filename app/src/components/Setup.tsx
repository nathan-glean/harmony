import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../api";
import type { Check } from "../types";
import { Skeleton } from "./Skeleton";

const GLYPH: Record<Check["status"], string> = { ok: "✓", warn: "○", fail: "✗" };

/**
 * The prerequisite checklist — harmony's only onboarding surface.
 *
 * harmony orchestrates tools it doesn't own (`claude`, `gh`, `git`, optionally `acli`), so on a
 * fresh machine the interesting failures are all environmental. Rather than let them arrive later
 * as four-second toasts from wherever a tool was first shelled out to, every prerequisite is probed
 * here and rendered with the exact command that fixes it. The Jira connect flow lives here too —
 * detect → offer install → show the auth command → Re-check is the shape this generalises.
 *
 * Deliberately non-blocking: the user can navigate away at any point, and optional rows (`○`)
 * never gate anything.
 */
export function Setup({
  checks,
  loading,
  onRecheck,
  onAddRepo,
  onFlash,
}: {
  checks: Check[];
  loading: boolean;
  /** Re-runs `preflight()` in the parent (which owns the result — the banner and nav dot read it). */
  onRecheck: () => Promise<void>;
  onAddRepo: (name: string, path: string) => Promise<void>;
  onFlash: (msg: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  const required = checks.filter((c) => c.required);
  const optional = checks.filter((c) => !c.required);

  const copy = (text: string) => {
    navigator.clipboard
      ?.writeText(text)
      .then(() => onFlash("Copied to clipboard"))
      .catch(() => {});
  };

  // Reuses the same folder picker as Settings; `add_repo` validates the choice (git work tree with
  // an `origin` remote) and the error surfaces as a toast.
  const pickRepo = async () => {
    const sel = await open({ directory: true, multiple: false, title: "Choose a git repository" });
    if (typeof sel !== "string") return;
    setBusy("repo");
    try {
      // The parent re-runs the checks after a successful add (it owns the result), so the row
      // flips to ✓ without a second probe pass here.
      await onAddRepo(sel.split("/").filter(Boolean).pop() ?? "repo", sel);
    } finally {
      setBusy(null);
    }
  };

  const installAcli = async () => {
    setBusy("acli");
    try {
      const v = await api.installAcli();
      onFlash(`Installed ${v || "acli"}`);
      await onRecheck();
    } catch (e) {
      onFlash(String(e));
    } finally {
      setBusy(null);
    }
  };

  const recheck = async () => {
    setBusy("recheck");
    try {
      await onRecheck();
    } finally {
      setBusy(null);
    }
  };

  const row = (c: Check) => (
    <div className={"setup-row status-" + c.status} key={c.id}>
      {/* The glyph is the whole status signal, so it carries the label for screen readers too. */}
      <span className={"chk chk-" + c.status} role="img" aria-label={c.status} title={c.status}>
        {GLYPH[c.status]}
      </span>
      <div className="setup-body">
        <div className="setup-label">{c.label}</div>
        <div className="setup-detail">{c.detail}</div>
        {c.fix && (
          <div className="setup-fix">
            <pre className="cmd">{c.fix}</pre>
            <button className="ghost" onClick={() => copy(c.fix)}>
              Copy
            </button>
          </div>
        )}
        {c.docs_url && (
          <a className="link" href={c.docs_url} target="_blank" rel="noreferrer">
            {c.id === "claude" ? "How to install Claude Code" : "Read more"}
          </a>
        )}
      </div>
      <div className="setup-actions">
        {c.id === "repo" && (
          <button disabled={busy !== null} onClick={pickRepo}>
            {busy === "repo" ? "Adding…" : "Choose folder…"}
          </button>
        )}
        {/* acli missing → we can install it; acli present but logged out → only the user can. */}
        {c.id === "jira" && c.fix.includes("brew install acli") && (
          <button disabled={busy !== null} onClick={installAcli}>
            {busy === "acli" ? "Installing… (may take a minute)" : "Install with Homebrew"}
          </button>
        )}
        {c.status !== "ok" && (
          <button disabled={busy !== null} onClick={recheck}>
            Re-check
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="sessions setup">
      <div className="setup-head">
        <div>
          <h3>Setup</h3>
          <p className="muted">
            harmony works by driving your own tools, so it needs them installed and signed in.
            Everything under <strong>Required</strong> has to pass before a ticket can go from an
            idea to a merged PR. Optional rows never block anything. The same checklist is available
            in a terminal as <code>harmony doctor</code>.
          </p>
        </div>
        <span className="spacer" />
        <button disabled={busy !== null || loading} onClick={recheck}>
          {loading || busy === "recheck" ? "Checking…" : "Re-check all"}
        </button>
      </div>

      {checks.length === 0 ? (
        loading ? (
          <Skeleton lines={5} />
        ) : (
          <p className="empty">Couldn't run the checks — try Re-check.</p>
        )
      ) : (
        <>
          <h4>Required</h4>
          {required.map(row)}
          <h4>Optional</h4>
          {optional.map(row)}
        </>
      )}
    </div>
  );
}
