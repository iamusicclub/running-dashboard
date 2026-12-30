import { get, put } from "@vercel/blob";
import { checkedRunNote, type SavedRunNote } from "./run-notes";

export function hasRunNoteStore() {
  return Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN);
}

export async function readRunNote(athleteId: number, activityId: string): Promise<SavedRunNote> {
  const file = await get(notePath(athleteId, activityId), {
    access: "private",
    useCache: false,
    abortSignal: AbortSignal.timeout(8000),
  });
  if (!file) return { note: "", revision: null };
  if (file.statusCode !== 200 || !file.blob.etag) throw new Error("Note unavailable.");
  const { note } = await new Response(file.stream).json();
  if (typeof note !== "string") throw new Error("Note unavailable.");
  return { note: checkedRunNote(note), revision: file.blob.etag };
}

export async function writeRunNote(
  athleteId: number,
  activityId: string,
  note: string,
  revision: string | null,
): Promise<{ record: SavedRunNote; conflict: boolean }> {
  try {
    // A cleared note keeps a revision so a stale browser copy cannot recreate it.
    const file = await put(notePath(athleteId, activityId), JSON.stringify({ note }), {
      access: "private",
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: revision !== null,
      ifMatch: revision ?? undefined,
      abortSignal: AbortSignal.timeout(8000),
    });
    return { record: { note, revision: file.etag }, conflict: false };
  } catch (error) {
    const latest = await readRunNote(athleteId, activityId);
    if (latest.revision === revision) throw error;
    // An identical, already-applied write can be safely acknowledged on retry.
    return { record: latest, conflict: latest.note !== note };
  }
}

function notePath(athleteId: number, activityId: string) {
  return ["run-journal", "notes-v1", athleteId, activityId + ".json"].join("/");
}
