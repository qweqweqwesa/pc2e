export const MAX_NOTE_FILE_BYTES = 50 * 1024 * 1024;
export interface NoteAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
  fileName: string;
  owner: string;
  sha256?: string;
}
export function isNoteAttachment(value: unknown): value is NoteAttachment {
  if (!value || typeof value !== "object") return false;
  const a = value as NoteAttachment;
  return (
    typeof a.id === "string" &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(a.id) &&
    typeof a.name === "string" &&
    a.name.length > 0 &&
    a.name.length <= 1024 &&
    typeof a.mime === "string" &&
    a.mime.length <= 255 &&
    typeof a.owner === "string" &&
    a.owner.length > 0 &&
    a.owner.length <= 136 &&
    Number.isSafeInteger(a.size) &&
    a.size >= 0 &&
    a.size <= MAX_NOTE_FILE_BYTES &&
    typeof a.createdAt === "string" &&
    Number.isFinite(Date.parse(a.createdAt)) &&
    typeof a.fileName === "string" &&
    a.fileName.startsWith(a.id + ".") &&
    /^[a-f0-9-]{36}\.[a-z0-9]{1,12}$/.test(a.fileName) &&
    (a.sha256 === undefined ||
      (typeof a.sha256 === "string" && /^[a-f0-9]{64}$/.test(a.sha256)))
  );
}
export async function blobSha256(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await blob.arrayBuffer(),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
