export const maxRunNoteLength = 1500;

export function checkedRunNote(value: unknown) {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > maxRunNoteLength) {
    throw new Error("Run notes must be 1,500 characters or fewer.");
  }
  return value.trim();
}

export type SavedRunNote = {
  note: string;
  revision: string | null;
};
