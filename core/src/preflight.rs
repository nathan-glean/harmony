//! Preflight: "does this machine have what harmony needs, and if not, what do I run?"
//!
//! harmony is a thin orchestrator around external tools — `claude` drives every session, `gh`
//! opens and merges the PRs, `git` owns the worktrees — so a missing or unauthenticated binary
//! doesn't degrade a feature, it breaks the whole loop. Before this module those failures only
//! surfaced later, as a one-line toast from wherever the tool was first shelled out to.
//!
//! Each probe returns a [`Check`]: what was tested, whether it passed, and the exact command to
//! run when it didn't. The Setup view (and `harmony doctor`) render the same list, so the desktop
//! app and the terminal agree on what's wrong. Wording comes from [`crate::cmd_err`] wherever a
//! probe fails like any other tool call, so the copy matches what a failing session would say.
//!
//! Two deliberate limits:
//!
//! - **Presence, not authentication** (except `gh auth status`, which is cheap and offline).
//!   Claude Code's login can't be inspected without spending a call, so a signed-out `claude` is
//!   left to fail on the user's first session — where `cmd_err` explains it.
//! - **Every probe is bounded** ([`PROBE_TIMEOUT`]) and they all run concurrently. A hung binary
//!   costs a couple of seconds and one `Warn`, never a frozen Setup view.

use std::path::Path;
use std::time::Duration;

use anyhow::{anyhow, Result};
use serde::Serialize;
use tokio::process::Command;

use crate::store::Store;

/// Per-probe ceiling. Every check shells out, so one wedged binary must not stall the rest.
const PROBE_TIMEOUT: Duration = Duration::from_secs(2);

pub const CLAUDE_DOCS_URL: &str = "https://docs.claude.com/en/docs/claude-code/setup";
pub const GH_DOCS_URL: &str = "https://cli.github.com/";
pub const ACLI_DOCS_URL: &str = "https://developer.atlassian.com/cloud/acli/guides/install-macos/";

/// A check's outcome. `Warn` is reserved for optional checks and for partial trouble in a required
/// one (e.g. one of three repos went missing) — only `Fail` on a `required` check gates anything.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Ok,
    Warn,
    Fail,
}

/// One prerequisite, as rendered by the Setup view and `harmony doctor`.
#[derive(Debug, Clone, Serialize)]
pub struct Check {
    /// Stable identifier the UI keys rows on ("claude", "gh", "git", "repo", …).
    pub id: String,
    /// Short human label ("Claude Code").
    pub label: String,
    /// Required checks gate first launch and raise the Setup banner; optional ones never do.
    pub required: bool,
    pub status: Status,
    /// What we found — a version string on success, the actionable failure on `Fail`.
    pub detail: String,
    /// A copy-pasteable command that fixes it, or empty when there isn't a one-liner.
    pub fix: String,
    /// Where to read more, or empty.
    pub docs_url: String,
}

impl Check {
    fn new(
        id: &str,
        label: &str,
        required: bool,
        status: Status,
        detail: impl Into<String>,
    ) -> Self {
        Check {
            id: id.to_string(),
            label: label.to_string(),
            required,
            status,
            detail: detail.into(),
            fix: String::new(),
            docs_url: String::new(),
        }
    }

    fn fix(mut self, fix: &str) -> Self {
        self.fix = fix.to_string();
        self
    }

    fn docs(mut self, url: &str) -> Self {
        self.docs_url = url.to_string();
        self
    }

    /// A required check that actually failed — what gates first launch and raises the banner.
    pub fn blocks(&self) -> bool {
        self.required && self.status == Status::Fail
    }
}

/// Where the caller's knowledge of the hook port comes from.
///
/// The desktop app binds 8787 itself at startup, so a `TcpListener::bind` probe from inside the
/// running app *always* fails — it would report harmony's own listener as a conflict. The app
/// therefore remembers whether its startup bind succeeded and passes that verdict in; only the
/// CLI (where nothing of ours is listening) probes the port for real.
pub enum HookPort {
    /// harmony's own hook server is listening — the startup bind succeeded.
    Held,
    /// The startup bind failed; the error from that attempt.
    Unavailable(String),
    /// Nothing of ours holds the port: bind-probe it (the `harmony doctor` path).
    Probe,
}

/// Run every check concurrently and return them required-first, in a stable order.
pub async fn run(store: &Store, port: u16, hook_port: HookPort) -> Vec<Check> {
    // The proof row is only meaningful while proof-of-work capture is on (default on).
    let proof_on = store
        .get_setting("proof")
        .await
        .ok()
        .flatten()
        .map(|v| v != "off")
        .unwrap_or(true);

    let (claude, gh, git, repo, jira, hookp, proof) = tokio::join!(
        check_claude(),
        check_gh(),
        check_git(),
        check_repo(store),
        check_jira(),
        check_hook_port(port, hook_port),
        check_proof(proof_on),
    );

    let mut out = vec![claude, gh, git, repo, jira, hookp];
    if let Some(proof) = proof {
        out.push(proof);
    }
    out
}

/// Whether any required check failed — the single signal the UI gates first launch on.
pub fn blocked(checks: &[Check]) -> bool {
    checks.iter().any(Check::blocks)
}

// ---- repo validation -----------------------------------------------------

/// Whether a folder is usable as a harmony repo: a git work tree **with an `origin` remote**.
///
/// Both halves are load-bearing. No work tree means `git worktree add` can't create the ticket's
/// branch; no `origin` means `gh` has nothing to push to, so every ticket would die at the PR step.
/// Catching it at registration turns a confusing mid-flow failure into one sentence up front.
pub fn validate_repo(path: &str) -> Result<()> {
    if !Path::new(path).is_dir() {
        return Err(anyhow!("not a directory: {path}"));
    }
    if git_out(path, &["rev-parse", "--show-toplevel"]).is_none() {
        return Err(anyhow!(
            "not a git repository: {path} — choose the folder that contains .git"
        ));
    }
    if git_out(path, &["remote", "get-url", "origin"]).is_none() {
        return Err(anyhow!(
            "{path} has no `origin` remote — harmony opens PRs with `gh`, which needs one"
        ));
    }
    Ok(())
}

/// `git -C <dir> <args>`, returning trimmed stdout on success and `None` on any failure. Used only
/// for yes/no facts about a folder, so the distinction between "git missing" and "not a repo" is
/// the `git` check's job, not this one's.
fn git_out(dir: &str, args: &[&str]) -> Option<String> {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(args)
        .env("PATH", crate::jira::bin_path())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() {
        None
    } else {
        Some(s)
    }
}

// ---- PATH lookup ---------------------------------------------------------

/// Whether `bin` resolves to a file on harmony's augmented PATH — a `which`-style lookup with no
/// subprocess, so it's cheap enough to call on every session spawn.
pub fn on_path(bin: &str) -> bool {
    if bin.contains('/') {
        return Path::new(bin).is_file();
    }
    crate::jira::bin_path()
        .split(':')
        .filter(|d| !d.is_empty())
        .any(|d| Path::new(d).join(bin).is_file())
}

/// `Ok(())` when `bin` is on PATH, else the "not installed" wording a failed spawn would produce.
///
/// This exists because `portable_pty` reports a missing binary as an opaque PTY error — checking
/// first is how the interactive session path produces the same message as the headless one.
pub fn ensure_on_path(bin: &str) -> Result<()> {
    if on_path(bin) {
        return Ok(());
    }
    Err(crate::cmd_err::spawn_error(
        bin,
        &std::io::Error::new(std::io::ErrorKind::NotFound, "not found on PATH"),
    ))
}

// ---- probes --------------------------------------------------------------

/// What running a probe command told us.
enum Probe {
    /// Exited 0 — trimmed stdout (or stderr, for tools that report to it).
    Ok(String),
    /// Ran but exited non-zero — trimmed stderr (falling back to stdout).
    Failed(String),
    /// The binary isn't installed / not on PATH.
    Missing,
    /// Couldn't be run, or didn't answer inside [`PROBE_TIMEOUT`].
    Unavailable(String),
}

/// Run `bin args…` with harmony's augmented PATH, bounded by [`PROBE_TIMEOUT`].
///
/// macOS GUI apps inherit a minimal PATH that omits the Homebrew dirs, so a probe without
/// [`crate::jira::bin_path`] would report an installed tool as missing (the same fix `jira.rs`
/// already applies to `acli`).
async fn probe(bin: &str, args: &[&str]) -> Probe {
    let fut = Command::new(bin)
        .args(args)
        .env("PATH", crate::jira::bin_path())
        .kill_on_drop(true)
        .output();
    match tokio::time::timeout(PROBE_TIMEOUT, fut).await {
        Err(_) => Probe::Unavailable(format!("`{bin} {}` timed out", args.join(" "))),
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => Probe::Missing,
        Ok(Err(e)) => Probe::Unavailable(crate::cmd_err::spawn_error(bin, &e).to_string()),
        Ok(Ok(out)) => {
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            if out.status.success() {
                Probe::Ok(if stdout.is_empty() { stderr } else { stdout })
            } else {
                Probe::Failed(if stderr.is_empty() { stdout } else { stderr })
            }
        }
    }
}

/// The first non-empty line of a `--version` output — `gh` and `claude` both add extra lines.
fn version_line(out: &str) -> String {
    out.lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("")
        .to_string()
}

// ---- required checks -----------------------------------------------------

/// `claude` drives every harmony session, interactive and headless.
async fn check_claude() -> Check {
    let c = |status, detail: &str| Check::new("claude", "Claude Code", true, status, detail);
    match probe("claude", &["--version"]).await {
        Probe::Ok(out) => c(
            Status::Ok,
            &format!(
                "{} — harmony signs in with your own Claude Code login (it stores no API key); \
                 you'll be prompted in the terminal on your first session if you aren't logged in.",
                version_line(&out)
            ),
        ),
        Probe::Missing => {
            c(Status::Fail, "claude is not installed or not on your PATH").docs(CLAUDE_DOCS_URL)
        }
        Probe::Failed(err) => c(
            Status::Fail,
            &crate::cmd_err::classify("claude", &err).to_string(),
        )
        .docs(CLAUDE_DOCS_URL),
        Probe::Unavailable(err) => c(Status::Fail, &err).docs(CLAUDE_DOCS_URL),
    }
}

/// `gh` opens, comments on, and merges the PRs — the only check where we look at auth, because
/// `gh auth status` is a local, offline read.
async fn check_gh() -> Check {
    let c = |status, detail: &str| Check::new("gh", "GitHub CLI", true, status, detail);
    match probe("gh", &["--version"]).await {
        Probe::Missing => {
            return c(Status::Fail, "gh is not installed or not on your PATH")
                .fix("brew install gh")
                .docs(GH_DOCS_URL)
        }
        Probe::Failed(err) => {
            return c(
                Status::Fail,
                &crate::cmd_err::classify("gh", &err).to_string(),
            )
            .docs(GH_DOCS_URL)
        }
        Probe::Unavailable(err) => return c(Status::Fail, &err).docs(GH_DOCS_URL),
        Probe::Ok(_) => {}
    }
    // Installed — now is it logged in? `gh auth status` writes to stdout on current versions and
    // stderr on older ones; `probe` hands back whichever is non-empty.
    match probe("gh", &["auth", "status"]).await {
        Probe::Ok(out) => match parse_gh_auth(&out) {
            Some(acct) => c(Status::Ok, &format!("authenticated as {acct}")),
            None => c(Status::Ok, "authenticated"),
        },
        Probe::Failed(_) => c(Status::Fail, "gh is installed but not authenticated")
            .fix("gh auth login")
            .docs(GH_DOCS_URL),
        Probe::Missing => c(Status::Fail, "gh is not installed or not on your PATH")
            .fix("brew install gh")
            .docs(GH_DOCS_URL),
        Probe::Unavailable(err) => c(Status::Warn, &err),
    }
}

/// Account + host from `gh auth status`, e.g. `nathan (github.com)`.
///
/// Two shapes are in the wild: current gh prints `Logged in to github.com account NAME (…)`,
/// older versions `Logged in to github.com as NAME (…)`. Both are parsed; anything else falls
/// back to a bare "authenticated".
fn parse_gh_auth(text: &str) -> Option<String> {
    for line in text.lines() {
        let Some(rest) = line.split_once("Logged in to ").map(|(_, r)| r) else {
            continue;
        };
        let mut words = rest.split_whitespace();
        let host = words.next()?;
        // The word after `account`/`as` is the login; older/newer gh differ only in that keyword.
        let account = match words.next() {
            Some("account") | Some("as") => words.next(),
            other => other,
        };
        let account = account?.trim_matches(|c: char| !c.is_ascii_graphic());
        if account.is_empty() {
            return None;
        }
        return Some(format!("{account} ({host})"));
    }
    None
}

/// `git` owns the worktrees every session runs in.
async fn check_git() -> Check {
    let c = |status, detail: &str| Check::new("git", "git", true, status, detail);
    match probe("git", &["--version"]).await {
        Probe::Ok(out) => c(Status::Ok, &version_line(&out)),
        Probe::Missing => c(Status::Fail, "git is not installed or not on your PATH")
            .fix("xcode-select --install"),
        Probe::Failed(err) => c(
            Status::Fail,
            &crate::cmd_err::classify("git", &err).to_string(),
        ),
        Probe::Unavailable(err) => c(Status::Fail, &err),
    }
}

/// At least one registered repo that harmony can actually work in. Registered-but-broken repos
/// (moved, deleted, `origin` dropped) are reported per-repo and never silently unregistered.
async fn check_repo(store: &Store) -> Check {
    let c =
        |status, detail: &str| Check::new("repo", "A repository to work in", true, status, detail);
    let repos = match store.list_repos().await {
        Ok(r) => r,
        Err(e) => return c(Status::Fail, &format!("couldn't read the repo list: {e}")),
    };
    if repos.is_empty() {
        return c(
            Status::Fail,
            "no repositories registered — add the folder of a git repo with an `origin` remote",
        );
    }
    let mut bad = Vec::new();
    for r in &repos {
        if let Err(e) = validate_repo(&r.path) {
            bad.push(format!("{}: {e}", r.name));
        }
    }
    let good = repos.len() - bad.len();
    if bad.is_empty() {
        let names: Vec<&str> = repos.iter().map(|r| r.name.as_str()).collect();
        return c(
            Status::Ok,
            &format!(
                "{} registered — {}",
                plural(repos.len(), "repository", "repositories"),
                names.join(", ")
            ),
        );
    }
    let problems = bad.join("\n");
    if good == 0 {
        c(Status::Fail, &format!("no usable repository:\n{problems}"))
    } else {
        // Some repos still work, so nothing is blocked — but say which ones don't.
        c(
            Status::Warn,
            &format!(
                "{good} of {} usable; the rest need attention:\n{problems}",
                repos.len()
            ),
        )
    }
}

fn plural(n: usize, one: &str, many: &str) -> String {
    if n == 1 {
        format!("{n} {one}")
    } else {
        format!("{n} {many}")
    }
}

// ---- optional checks -----------------------------------------------------

/// Jira is entirely opt-in: without `acli` harmony just runs on local tickets.
async fn check_jira() -> Check {
    let c = |status, detail: &str| Check::new("jira", "Jira (optional)", false, status, detail);
    match probe("acli", &["--version"]).await {
        Probe::Ok(_) => {}
        Probe::Missing => {
            return c(
                Status::Warn,
                "the Atlassian CLI (acli) isn't installed — harmony works without it, \
                 you just won't see your assigned Jira issues on the board",
            )
            .fix("brew tap atlassian/homebrew-acli\nbrew install acli")
            .docs(ACLI_DOCS_URL)
        }
        Probe::Failed(err) => {
            return c(
                Status::Warn,
                &crate::cmd_err::classify("acli", &err).to_string(),
            )
            .docs(ACLI_DOCS_URL)
        }
        Probe::Unavailable(err) => return c(Status::Warn, &err).docs(ACLI_DOCS_URL),
    }
    match probe("acli", &["jira", "auth", "status"]).await {
        Probe::Ok(out) => match crate::jira::extract_site(&out) {
            Some(site) => c(Status::Ok, &format!("connected to {site}")),
            None => c(Status::Ok, "connected"),
        },
        _ => c(
            Status::Warn,
            "acli is installed but not logged in — run this in a terminal (it opens a browser; \
             no API key, no app registration)",
        )
        .fix("acli jira auth login"),
    }
}

/// The local hook server's port. Claude's hooks POST session events to it, so a taken port doesn't
/// stop work — it silently costs harmony its view of what sessions are doing.
async fn check_hook_port(port: u16, state: HookPort) -> Check {
    let c =
        |status, detail: &str| Check::new("hook_port", "Hook server port", false, status, detail);
    let degraded = format!(
        "port {port} is in use by something else — Claude's hooks can't reach harmony, so live \
         session tracking and the autonomy loop will silently degrade. Quit whatever holds it \
         (`lsof -nP -iTCP:{port}`) and restart harmony."
    );
    match state {
        HookPort::Held => c(
            Status::Ok,
            &format!("listening on 127.0.0.1:{port} — Claude's hooks can reach harmony"),
        ),
        HookPort::Unavailable(_) => {
            c(Status::Warn, &degraded).fix(&format!("lsof -nP -iTCP:{port}"))
        }
        HookPort::Probe => match tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
            Ok(l) => {
                drop(l);
                c(Status::Ok, &format!("127.0.0.1:{port} is free"))
            }
            Err(_) => c(Status::Warn, &degraded).fix(&format!("lsof -nP -iTCP:{port}")),
        },
    }
}

/// Proof-of-work capture drives a headless browser through `npx playwright`, so it needs Node's
/// `npx`. We probe for `npx` rather than for Playwright itself: `npx playwright --version` resolves
/// (and may download) the package, which is far too slow for a preflight — the proof session fetches
/// it on demand anyway. Returns `None` when proof capture is off, so the row simply isn't shown.
async fn check_proof(enabled: bool) -> Option<Check> {
    if !enabled {
        return None;
    }
    let c = |status, detail: &str| {
        Check::new("proof", "Proof capture (optional)", false, status, detail)
    };
    // Populated once by the first proof run and shared by every repo (see `settings::provision_proof_env`).
    let cached = std::env::var("HOME")
        .map(|h| Path::new(&h).join(".harmony/tools/pw-browsers"))
        .map(|p| {
            p.read_dir()
                .map(|mut d| d.next().is_some())
                .unwrap_or(false)
        })
        .unwrap_or(false);
    Some(match probe("npx", &["--version"]).await {
        Probe::Ok(out) => c(
            Status::Ok,
            &format!(
                "npx {} — {}",
                version_line(&out),
                if cached {
                    "Playwright's browser is already cached"
                } else {
                    "Playwright's browser downloads once, on the first proof run"
                }
            ),
        ),
        _ => c(
            Status::Warn,
            "npx (Node.js) isn't available — harmony can still review changes, but it can't \
             capture screenshots or video as proof of work",
        )
        .fix("brew install node"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command as SyncCommand;
    use std::sync::atomic::{AtomicU32, Ordering};

    static N: AtomicU32 = AtomicU32::new(0);

    /// A throwaway dir under the system temp dir (the convention used across the crate's tests —
    /// there's no `tempfile` dev-dependency).
    fn scratch(tag: &str) -> std::path::PathBuf {
        let n = N.fetch_add(1, Ordering::SeqCst);
        let p = std::env::temp_dir().join(format!(
            "harmony-preflight-{tag}-{}-{n}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    fn git(dir: &Path, args: &[&str]) {
        assert!(SyncCommand::new("git")
            .arg("-C")
            .arg(dir)
            .args(args)
            .status()
            .unwrap()
            .success());
    }

    #[test]
    fn version_line_takes_the_first_real_line() {
        assert_eq!(
            version_line("gh version 2.62.0 (2024-11-14)\nhttps://x"),
            "gh version 2.62.0 (2024-11-14)"
        );
        assert_eq!(
            version_line("\n  2.1.3 (Claude Code)  \n"),
            "2.1.3 (Claude Code)"
        );
        assert_eq!(version_line(""), "");
    }

    #[test]
    fn parses_current_gh_auth_status() {
        let out = "github.com\n  ✓ Logged in to github.com account octocat (keyring)\n  \
                   - Active account: true\n  - Token: gho_************\n";
        assert_eq!(parse_gh_auth(out).as_deref(), Some("octocat (github.com)"));
    }

    #[test]
    fn parses_legacy_and_enterprise_gh_auth_status() {
        // Older gh said "as NAME"; a GitHub Enterprise host isn't github.com.
        let out = "  ✓ Logged in to ghe.example.com as octocat (oauth_token)\n";
        assert_eq!(
            parse_gh_auth(out).as_deref(),
            Some("octocat (ghe.example.com)")
        );
    }

    #[test]
    fn rejects_not_logged_in_gh_auth_status() {
        let out = "github.com\n  X You are not logged into any GitHub hosts. \
                   To log in, run: gh auth login\n";
        assert_eq!(parse_gh_auth(out), None);
    }

    #[test]
    fn validate_repo_rejects_a_missing_path() {
        let p = scratch("missing");
        let path = p.join("nope").to_string_lossy().to_string();
        let e = validate_repo(&path).unwrap_err().to_string();
        assert!(e.contains("not a directory"), "{e}");
        let _ = std::fs::remove_dir_all(&p);
    }

    #[test]
    fn validate_repo_rejects_a_plain_directory() {
        let p = scratch("plain");
        let e = validate_repo(&p.to_string_lossy()).unwrap_err().to_string();
        assert!(e.contains("not a git repository"), "{e}");
        assert!(
            e.contains(".git"),
            "the fix should tell them what to pick: {e}"
        );
        let _ = std::fs::remove_dir_all(&p);
    }

    #[test]
    fn validate_repo_rejects_a_repo_without_origin() {
        let p = scratch("no-origin");
        git(&p, &["init", "-q", "-b", "main"]);
        let e = validate_repo(&p.to_string_lossy()).unwrap_err().to_string();
        assert!(e.contains("no `origin` remote"), "{e}");
        let _ = std::fs::remove_dir_all(&p);
    }

    #[test]
    fn validate_repo_accepts_a_repo_with_origin() {
        let p = scratch("ok");
        git(&p, &["init", "-q", "-b", "main"]);
        git(
            &p,
            &["remote", "add", "origin", "https://github.com/o/r.git"],
        );
        validate_repo(&p.to_string_lossy()).unwrap();
        let _ = std::fs::remove_dir_all(&p);
    }

    #[test]
    fn on_path_finds_a_real_binary_and_misses_a_fake_one() {
        // `git` is a hard requirement of the test suite itself, so it's always there.
        assert!(on_path("git"));
        assert!(!on_path("harmony-definitely-not-a-real-binary"));
        // An explicit path is checked directly rather than searched for.
        assert!(!on_path("/nope/harmony-not-here"));
        let e = ensure_on_path("harmony-definitely-not-a-real-binary")
            .unwrap_err()
            .to_string();
        assert!(e.contains("not installed or not on your PATH"), "{e}");
    }

    #[test]
    fn blocks_only_on_failing_required_checks() {
        let required_fail = Check::new("x", "X", true, Status::Fail, "");
        let required_warn = Check::new("x", "X", true, Status::Warn, "");
        let optional_fail = Check::new("y", "Y", false, Status::Fail, "");
        assert!(required_fail.blocks());
        assert!(!required_warn.blocks());
        assert!(!optional_fail.blocks());
        assert!(blocked(&[required_warn.clone(), required_fail]));
        assert!(!blocked(&[required_warn, optional_fail]));
    }
}
