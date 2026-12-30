"use client";

import { useEffect, useState } from "react";
import type { SavedRunNote } from "../../lib/run-notes";

const browserNotesKey = "run-journal-run-notes-v1";

type NoteView = {
  mode: "loading" | "local" | "synced" | "unavailable";
  record: SavedRunNote;
  browserCopy?: string;
  message?: string;
};

type NoteResponse = { available: true; record: SavedRunNote } | { available: false };

const emptyNote: SavedRunNote = { note: "", revision: null };
const loading: NoteView = { mode: "loading", record: emptyNote };

function readBrowserNotes(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(browserNotesKey) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function browserNote(activityId: number) {
  const note = readBrowserNotes()[activityId];
  return typeof note === "string" ? note : "";
}

function writeBrowserNote(activityId: number, note: string) {
  const notes = { ...readBrowserNotes() };
  if (note) notes[activityId] = note;
  else delete notes[activityId];
  localStorage.setItem(browserNotesKey, JSON.stringify(notes));
}

function clearImportedNote(activityId: number, imported: string) {
  try {
    if (browserNote(activityId) === imported) writeBrowserNote(activityId, "");
  } catch {
    // The journal already confirmed the server saved this copy.
  }
}

async function requestNote(activityId: number, init: RequestInit) {
  const response = await fetch("/api/run-notes?activity=" + activityId, {
    cache: "no-store",
    ...init,
  });
  const data = await response.json();
  if (!response.ok && response.status !== 409)
    throw new Error(data.error || "Run notes could not sync.");
  return { data: data as NoteResponse, conflict: response.status === 409 };
}

async function putNote(
  activityId: number,
  athleteId: number,
  note: string,
  revision: string | null,
  signal?: AbortSignal,
) {
  const { data, conflict } = await requestNote(activityId, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ athleteId, note, revision }),
    signal,
  });
  if (!data.available) throw new Error("Run notes could not sync.");
  return { record: data.record, conflict };
}

export default function useRunNote(activityId: number | undefined, athleteId: number | null) {
  const key = activityId && athleteId ? athleteId + ":" + activityId : "";
  const [state, setState] = useState<{ key: string; view: NoteView }>();
  const [attempt, setAttempt] = useState(0);
  const view = state?.key === key ? state.view : loading;

  useEffect(() => {
    if (!activityId || !athleteId) return;
    const controller = new AbortController();
    const original = browserNote(activityId);

    async function load(id: number, owner: number) {
      try {
        const { data } = await requestNote(id, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!data.available) {
          setState({ key, view: { mode: "local", record: { ...emptyNote, note: original } } });
          return;
        }
        let record = data.record;
        if (record.revision === null && original) {
          const imported = await putNote(id, owner, original, null, controller.signal);
          record = imported.record;
        }
        if (controller.signal.aborted) return;
        if (original && record.note === original) clearImportedNote(id, original);
        setState({
          key,
          view: {
            mode: "synced",
            record,
            browserCopy: original && original !== record.note ? original : undefined,
          },
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({
          key,
          view: {
            mode: "unavailable",
            record: { ...emptyNote, note: original },
            message: error instanceof Error ? error.message : "Run notes could not sync.",
          },
        });
      }
    }
    void load(activityId, athleteId);
    return () => controller.abort();
  }, [activityId, athleteId, key, attempt]);

  async function save(note: string) {
    if (!activityId || !athleteId) throw new Error("Strava could not verify the run.");
    if (view.mode === "local") {
      writeBrowserNote(activityId, note);
      setState((current) => current?.key === key
        ? { key, view: { mode: "local", record: { ...emptyNote, note } } }
        : current);
      return;
    }
    if (view.mode !== "synced") throw new Error("Try syncing run notes before saving.");
    const { record, conflict } = await putNote(activityId, athleteId, note, view.record.revision);
    setState((current) => current?.key === key
      ? { key, view: { ...current.view, record } }
      : current);
    return { conflict };
  }

  function retry() {
    setState({ key, view: loading });
    setAttempt((value) => value + 1);
  }

  return { ...view, save, retry };
}
