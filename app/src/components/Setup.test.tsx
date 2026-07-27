// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Setup } from "./Setup";
import { api } from "../api";
import type { Check } from "../types";

// The Tauri bridge and the folder picker are both mocked: the interesting behaviour is which rows
// render, and that Re-check goes back to `preflight()`.
const preflight = vi.fn(() => Promise.resolve(CHECKS));
const installAcli = vi.fn(() => Promise.resolve("acli 1.3.19"));
vi.mock("../api", () => ({
  api: {
    preflight: () => preflight(),
    installAcli: () => installAcli(),
  },
}));

const pickedFolder = vi.fn(
  (): Promise<string | null> => Promise.resolve("/Users/dev/code/widgets")
);
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: () => pickedFolder(),
}));

function check(over: Partial<Check> & Pick<Check, "id">): Check {
  return {
    label: over.id,
    required: true,
    status: "ok",
    detail: "",
    fix: "",
    docs_url: "",
    ...over,
  };
}

const CHECKS: Check[] = [
  check({ id: "claude", label: "Claude Code", status: "ok", detail: "2.1.220 (Claude Code)" }),
  check({
    id: "gh",
    label: "GitHub CLI",
    status: "fail",
    detail: "gh is installed but not authenticated",
    fix: "gh auth login",
    docs_url: "https://cli.github.com/",
  }),
  check({
    id: "repo",
    label: "A repository to work in",
    status: "fail",
    detail: "no repositories registered",
  }),
  check({
    id: "jira",
    label: "Jira (optional)",
    required: false,
    status: "warn",
    detail: "the Atlassian CLI (acli) isn't installed",
    fix: "brew tap atlassian/homebrew-acli\nbrew install acli",
  }),
];

// `onRecheck` stands in for App's handler, which is what actually calls `preflight()`.
const onRecheck = vi.fn(async () => {
  await api.preflight();
});
const onAddRepo = vi.fn(() => Promise.resolve());

function renderSetup(checks: Check[] = CHECKS, loading = false) {
  return render(
    <Setup
      checks={checks}
      loading={loading}
      onRecheck={onRecheck}
      onAddRepo={onAddRepo}
      onFlash={() => {}}
    />
  );
}

afterEach(() => {
  cleanup();
  preflight.mockClear();
  installAcli.mockClear();
  onRecheck.mockClear();
  onAddRepo.mockClear();
  pickedFolder.mockClear();
});

describe("Setup checklist", () => {
  it("renders a row per check, split into required and optional", () => {
    renderSetup();
    // Headings, not the intro copy (which also says "Required").
    expect(screen.getByRole("heading", { name: "Required" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Optional" })).toBeTruthy();
    for (const c of CHECKS) expect(screen.getByText(c.label)).toBeTruthy();
    // One glyph per row, and the statuses are distinguishable (not all "✓").
    expect(screen.getAllByRole("img").map((n) => n.getAttribute("aria-label"))).toEqual([
      "ok",
      "fail",
      "fail",
      "warn",
    ]);
  });

  it("shows the fix command and docs link for a failing check", () => {
    renderSetup();
    expect(screen.getByText("gh auth login")).toBeTruthy();
    const link = screen.getByText("Read more") as HTMLAnchorElement;
    expect(link.href).toContain("cli.github.com");
    // The passing row needs neither.
    expect(screen.queryByText("2.1.220 (Claude Code)")).toBeTruthy();
  });

  it("offers Re-check only on rows that aren't passing", () => {
    renderSetup();
    // gh, repo and jira are not ok; claude is.
    expect(screen.getAllByText("Re-check")).toHaveLength(3);
  });

  it("re-runs preflight from the global Re-check", async () => {
    renderSetup();
    fireEvent.click(screen.getByText("Re-check all"));
    await waitFor(() => expect(preflight).toHaveBeenCalledTimes(1));
  });

  it("re-runs preflight from a row's Re-check", async () => {
    renderSetup();
    fireEvent.click(screen.getAllByText("Re-check")[0]);
    await waitFor(() => expect(preflight).toHaveBeenCalledTimes(1));
  });

  it("adds the picked folder as a repo", async () => {
    renderSetup();
    fireEvent.click(screen.getByText("Choose folder…"));
    // The repo name defaults to the folder's basename.
    await waitFor(() =>
      expect(onAddRepo).toHaveBeenCalledWith("widgets", "/Users/dev/code/widgets")
    );
  });

  it("installs acli from the Jira row when it's missing", async () => {
    renderSetup();
    fireEvent.click(screen.getByText("Install with Homebrew"));
    await waitFor(() => expect(installAcli).toHaveBeenCalledTimes(1));
    // …and re-checks afterwards, so the row flips without a manual click.
    await waitFor(() => expect(preflight).toHaveBeenCalledTimes(1));
  });

  it("doesn't offer the install button once acli is present", () => {
    renderSetup([
      check({
        id: "jira",
        label: "Jira (optional)",
        required: false,
        status: "warn",
        detail: "acli is installed but not logged in",
        fix: "acli jira auth login",
      }),
    ]);
    expect(screen.queryByText("Install with Homebrew")).toBeNull();
    expect(screen.getByText("acli jira auth login")).toBeTruthy();
  });

  it("shows a loading placeholder before the first result arrives", () => {
    renderSetup([], true);
    expect(screen.getByLabelText("Loading…")).toBeTruthy();
  });
});
