"use client";

import { useState } from "react";
import { maxRunNoteLength } from "../../lib/run-notes";

export default function RunNotes({
  value,
  canAssess,
  onSave,
}: {
  value: string;
  canAssess: boolean;
  onSave: (note: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState("");

  return (
    <section className="run-notes" aria-labelledby="run-notes-title">
      <div className="run-notes-head">
        <h4 id="run-notes-title">Run notes</h4>
        {draft === null && (
          <button
            className="action"
            type="button"
            onClick={() => {
              setDraft(value);
              setMessage("");
            }}
          >
            {value ? "Edit notes" : "Add notes"}
          </button>
        )}
      </div>
      {draft === null ? (
        value && <p className="session-description">{value}</p>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            try {
              onSave(draft.trim());
              setDraft(null);
              setMessage("Run notes saved.");
            } catch {
              setMessage("The browser could not save the run notes.");
            }
          }}
        >
          <textarea
            aria-labelledby="run-notes-title"
            rows={4}
            value={draft}
            placeholder="How did it feel? Add anything the watch missed."
            maxLength={maxRunNoteLength}
            onChange={(event) => setDraft(event.target.value)}
            autoFocus
          />
          <p className="run-meta">
            Saved in this browser. Your notes are sent to OpenAI when an AI assessment runs.
          </p>
          <div className="dialog-actions">
            <button className="action secondary" type="button" onClick={() => setDraft(null)}>
              Cancel
            </button>
            <button className="action primary" type="submit" disabled={draft.trim() === value}>
              {canAssess ? "Save and assess" : "Save notes"}
            </button>
          </div>
        </form>
      )}
      {message && <p className="run-meta" role="status">{message}</p>}
    </section>
  );
}
