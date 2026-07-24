// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  ConfirmChecklistHost,
  ConfirmChecklistModal,
  confirmChecklist,
  type ConfirmOptions,
} from "./ConfirmChecklist";

afterEach(() => {
  cleanup();
});

const worktreeOpts = (extra: ConfirmOptions["items"] = []): ConfirmOptions => ({
  title: "Delete worktree feat/foo?",
  confirmLabel: "Delete worktree",
  items: [
    { tone: "cut", text: "Removes the worktree from disk" },
    ...extra,
    { tone: "cut", text: "Forgets its sessions" },
    { tone: "keep", text: "Keeps the branch feat/foo" },
  ],
});

describe("ConfirmChecklistModal", () => {
  it("renders each item with the matching cut/keep tone class and glyph", () => {
    render(
      <ConfirmChecklistModal
        opts={worktreeOpts()}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );

    const cut = screen.getByText("Removes the worktree from disk").closest("li")!;
    const keep = screen.getByText("Keeps the branch feat/foo").closest("li")!;

    expect(cut.className).toContain("confirm-cut");
    expect(cut.querySelector(".confirm-glyph")!.textContent).toBe("✕");
    expect(keep.className).toContain("confirm-keep");
    expect(keep.querySelector(".confirm-glyph")!.textContent).toBe("✓");
  });

  it("shows the title and per-action confirm label", () => {
    render(
      <ConfirmChecklistModal
        opts={worktreeOpts()}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(screen.getByText("Delete worktree feat/foo?")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete worktree" })).toBeTruthy();
  });

  it("focuses Cancel on open (so Enter does not confirm)", () => {
    render(
      <ConfirmChecklistModal
        opts={worktreeOpts()}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Cancel" }));
  });

  it("only renders the dirty line when it is supplied", () => {
    const { rerender } = render(
      <ConfirmChecklistModal opts={worktreeOpts()} onCancel={() => {}} onConfirm={() => {}} />,
    );
    expect(screen.queryByText(/uncommitted change/)).toBeNull();

    rerender(
      <ConfirmChecklistModal
        opts={worktreeOpts([{ tone: "cut", text: "Discards 3 uncommitted changes" }])}
        onCancel={() => {}}
        onConfirm={() => {}}
      />,
    );
    expect(screen.getByText("Discards 3 uncommitted changes")).toBeTruthy();
  });

  it("Esc cancels", () => {
    let cancelled = false;
    render(
      <ConfirmChecklistModal
        opts={worktreeOpts()}
        onCancel={() => (cancelled = true)}
        onConfirm={() => {}}
      />,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(cancelled).toBe(true);
  });
});

describe("confirmChecklist imperative host", () => {
  it("resolves false when Cancel is clicked", async () => {
    render(<ConfirmChecklistHost />);
    const result = confirmChecklist(worktreeOpts());
    await screen.findByText("Delete worktree feat/foo?");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await expect(result).resolves.toBe(false);
    // The modal is torn down after resolving.
    await waitFor(() => expect(screen.queryByText("Delete worktree feat/foo?")).toBeNull());
  });

  it("resolves true only on the danger button", async () => {
    render(<ConfirmChecklistHost />);
    const result = confirmChecklist(worktreeOpts());
    await screen.findByText("Delete worktree feat/foo?");
    fireEvent.click(screen.getByRole("button", { name: "Delete worktree" }));
    await expect(result).resolves.toBe(true);
  });
});
