"use client";

import { useState } from "react";
import { maxRunNoteLength } from "../../lib/run-notes";

export default function RunNotes({
  value,
  mode,
  canAssess,
  browserCopy,
  syncError,
  onSave,
  onRetry,
}: {
  value: string;
  mode: "loading" | "local" | "synced" | "unavailable";
  canAssess: boolean;
  browserCopy?: string;
  syncError?: string;
  onSave: (note: string) => Promise<{ conflict: boolean } | undefined>;
  onRetry: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const canEdit = mode === "local" || mode === "synced";
  const locality = mode === "local"
    ? "Saved in this browser until account storage is connected."
    : "Saved to the journal for this Strava account.";

  return (
    <section className="run-notes" aria-labelledby="run-notes-title">
      <div className="run-notes-head">
        <h4 id="run-notes-title">Run notes</h4>
        {canEdit && draft === null && (
          <button
            className="action"
            type="button"
            onClick={() => {
              setDraft(value);
              setMessage("");
              setConflict(false);
            }}
          >
            {value ? "Edit notes" : "Add notes"}
          </button>
        )}
      </div>
      {mode === "loading" && <p className="run-meta" role="status">Loading run notes…</p>}
      {mode === "unavailable" && (
        <p className="run-meta" role="status">
          {syncError || "Run notes could not sync."}{" "}
          <button className="action" type="button" onClick={onRetry}>Retry notes sync</button>
        </p>
      )}
      {draft === null ? (
        value && <p className="session-description">{value}</p>
      ) : (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (!canEdit || saving || draft.trim() === value) return;
            setSaving(true);
            setMessage("");
            try {
              const result = await onSave(draft.trim());
              if (result?.conflict) {
                setConflict(true);
                setMessage("This note changed on another device. Review the synced version before saving.");
              } else {
                setDraft(null);
                setConflict(false);
                setMessage(mode === "synced" ? "Run notes synced." : "Run notes saved in this browser.");
              }
            } catch (error) {
              setMessage(error instanceof Error && error.name !== "TypeError" ? error.message : "The run notes could not be saved. Try again.");
            } finally {
              setSaving(false);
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
            readOnly={saving}
            autoFocus
          />
          <p className="run-meta">
            {locality} Your notes are sent to OpenAI when an AI assessment runs.
          </p>
          {conflict && (
            <p className="run-meta session-description">
              <strong>Synced version</strong>{" "}{value || "The note was cleared."}
            </p>
          )}
          <div className="dialog-actions">
            <button className="action secondary" type="button" disabled={saving} onClick={() => {
              setDraft(null);
              setMessage("");
              setConflict(false);
            }}>
              Cancel
            </button>
            <button className="action primary" type="submit" disabled={!canEdit || saving || draft.trim() === value}>
              {saving ? "Saving…" : canAssess ? "Save and assess" : "Save notes"}
            </button>
          </div>
        </form>
      )}
      {browserCopy && (
        <details className="run-meta">
          <summary>Earlier note from this browser</summary>
          <p className="session-description">{browserCopy}</p>
        </details>
      )}
      {message && <p className="run-meta" role="status">{message}</p>}
    </section>
  );
}
