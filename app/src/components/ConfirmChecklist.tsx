import { useEffect, useRef, useState } from "react";

/// Reusable in-app confirmation for destructive actions. Instead of a native OS dialog (which can
/// only show a plain message), this renders a scannable, color-toned checklist of consequences —
/// `cut` items (✕, red) for what is destroyed, `keep` items (✓, green) for what survives — modelled
/// on the ticket-detail modal. Used via the imperative `confirmChecklist(opts)` helper below, so
/// call sites keep the familiar `const ok = await confirmChecklist(...); if (!ok) return;` shape.

export type ConfirmTone = "cut" | "keep";
export type ConfirmItem = { tone: ConfirmTone; text: string };
export type ConfirmOptions = {
  title: string;
  confirmLabel: string; // danger button text (per-action)
  items: ConfirmItem[];
};

// Presentational modal — pure and easy to test in isolation. Focuses Cancel on open; Esc and
// backdrop-click cancel; only the danger button confirms.
export function ConfirmChecklistModal({
  opts,
  onCancel,
  onConfirm,
}: {
  opts: ConfirmOptions;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);

  // Focus Cancel on open — the safe default, and so Enter (which activates the focused button)
  // cancels rather than confirming the delete.
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  // Esc cancels. This modal stacks above the ticket-detail modal, which has its own document-level
  // Esc handler. Listen in the CAPTURE phase and stop immediate propagation so Esc dismisses only
  // this confirm dialog, never also the ticket modal underneath.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        e.preventDefault();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onCancel]);

  return (
    <div
      className="modal-backdrop confirm-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="modal confirm-modal" role="dialog" aria-modal="true">
        <div className="confirm-title">{opts.title}</div>
        <ul className="confirm-list">
          {opts.items.map((it, i) => (
            <li key={i} className={"confirm-item confirm-" + it.tone}>
              <span className="confirm-glyph" aria-hidden="true">
                {it.tone === "cut" ? "✕" : "✓"}
              </span>
              <span className="confirm-text">{it.text}</span>
            </li>
          ))}
        </ul>
        <div className="confirm-actions">
          <button ref={cancelRef} className="confirm-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button className="danger confirm-danger" onClick={onConfirm}>
            {opts.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// Imperative bridge: a single host is mounted at the App root and registers this resolver, so any
// module can call `confirmChecklist(opts)` and await a boolean without threading props/context.
let externalConfirm: ((opts: ConfirmOptions) => Promise<boolean>) | null = null;

export function confirmChecklist(opts: ConfirmOptions): Promise<boolean> {
  if (!externalConfirm) return Promise.resolve(false);
  return externalConfirm(opts);
}

// Mount ONCE near the App root. Renders the modal on demand and resolves the pending promise.
export function ConfirmChecklistHost() {
  const [pending, setPending] = useState<{
    opts: ConfirmOptions;
    resolve: (v: boolean) => void;
  } | null>(null);

  useEffect(() => {
    externalConfirm = (opts) =>
      new Promise<boolean>((resolve) => setPending({ opts, resolve }));
    return () => {
      externalConfirm = null;
    };
  }, []);

  if (!pending) return null;

  const finish = (v: boolean) => {
    pending.resolve(v);
    setPending(null);
  };

  return (
    <ConfirmChecklistModal
      opts={pending.opts}
      onCancel={() => finish(false)}
      onConfirm={() => finish(true)}
    />
  );
}
