import { useState } from "react";
import type { Ticket, SessionProgress } from "../types";
import { COLUMNS, COLUMN_LABELS, parseActivity } from "../types";
import { ProgressLine } from "./ProgressLine";

export function Board({
  tickets,
  selectedId,
  progress,
  openingPr,
  onSelect,
  onMove,
  setupIncomplete,
  jiraConnected,
  onOpenSetup,
  onNewTicket,
}: {
  tickets: Ticket[];
  selectedId: number | null;
  progress: Record<number, SessionProgress>;
  openingPr: Set<number>;
  onSelect: (t: Ticket) => void;
  onMove: (id: number, status: string) => void;
  /** A required prerequisite is failing — the empty board says so instead of "no tickets". */
  setupIncomplete: boolean;
  jiraConnected: boolean;
  onOpenSetup: () => void;
  onNewTicket: () => void;
}) {
  const [overCol, setOverCol] = useState<string | null>(null);

  return (
    <div className="board">
      {COLUMNS.map((col) => {
        const items = tickets.filter((t) => t.status === col);
        return (
          <div
            className={"column" + (overCol === col ? " dragover" : "")}
            key={col}
            onDragOver={(e) => {
              e.preventDefault();
              if (overCol !== col) setOverCol(col);
            }}
            onDragLeave={(e) => {
              if (e.currentTarget === e.target) setOverCol(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setOverCol(null);
              const id = Number(e.dataTransfer.getData("text/plain"));
              if (id) onMove(id, col);
            }}
          >
            <div className="column-header">
              {COLUMN_LABELS[col]} <span className="count">{items.length}</span>
            </div>
            <div className="column-body">
              {items.map((t) => {
                const act = parseActivity(t.activity);
                // The pill is the single status signal; the hard "no repo" gate keeps its own badge
                // (always derivable, shown before the first activity compute).
                const showPill =
                  act && act.category !== "idle" && act.label !== "Assign a repo";
                return (
                <button
                  key={t.id}
                  className={
                    "card" +
                    (t.id === selectedId ? " selected" : "") +
                    (openingPr.has(t.id) ? " card-busy" : "")
                  }
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("text/plain", String(t.id));
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onClick={() => onSelect(t)}
                >
                  <div className="card-key">
                    {t.jira_key ?? <span className="local">local #{t.id}</span>}
                    {t.repo_id == null ? (
                      <span className="card-norepo" title="Assign a repo before moving this ticket">
                        ⚠ no repo
                      </span>
                    ) : null}
                  </div>
                  <div className="card-title">{t.title}</div>
                  {showPill && (
                    <span
                      className={"card-activity act-" + act!.category}
                      title={act!.detail ?? ""}
                    >
                      {act!.label}
                    </span>
                  )}
                  {progress[t.id] && (
                    <ProgressLine p={progress[t.id]} className="card-progress" />
                  )}
                  {openingPr.has(t.id) && (
                    <div className="card-loading">
                      <span className="spinner" />
                      Opening PR…
                    </div>
                  )}
                </button>
                );
              })}
            </div>
          </div>
        );
      })}

      {/* Five empty columns of `0` tell a new user nothing about what to do next. The overlay is
          click-through (`pointer-events: none`) except for its own card, so dropping still works. */}
      {tickets.length === 0 && (
        <div className="board-empty">
          <div className="board-empty-card">
            {setupIncomplete ? (
              <>
                <h3>Finish setup to get started</h3>
                <p>
                  harmony runs your tickets with Claude Code, opens their PRs with <code>gh</code>{" "}
                  and works in a git worktree per ticket — one of those isn't ready yet.
                </p>
                <div className="board-empty-actions">
                  <button onClick={onOpenSetup}>Open Setup</button>
                </div>
              </>
            ) : (
              <>
                <h3>No tickets yet</h3>
                <p>
                  Tickets arrive two ways: connect Jira to pull the issues assigned to you, or create
                  a local one — Claude interviews you to turn the idea into a spec.
                </p>
                <p className="board-empty-flow">
                  From <strong>Todo</strong>, drag a ticket to <strong>In Progress</strong> and Claude
                  implements it in its own worktree; it comes back for your review, then goes out as a
                  PR, then <strong>Done</strong>.
                </p>
                <div className="board-empty-actions">
                  <button onClick={onNewTicket}>+ New ticket</button>
                  {!jiraConnected && <button onClick={onOpenSetup}>Connect Jira</button>}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
