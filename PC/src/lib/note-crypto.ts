import { isNote, type Note } from "./model.ts";
export interface LockedContent {
  version: 1;
  salt: string;
  iv: string;
  ciphertext: string;
}
function b64(bytes: Uint8Array) {
  let result = "";
  for (let i = 0; i < bytes.length; i += 8192)
    result += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(result);
}
function bytes(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}
async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}
export async function lockNote(
  note: Note,
  password: string,
): Promise<Partial<Note>> {
  if (password.length < 8) throw Error("암호는 8자 이상으로 입력하세요.");
  if (note.attachments?.length || note.tags?.length)
    throw Error("태그 또는 파일 첨부가 있는 메모는 현재 잠글 수 없습니다.");
  const salt = crypto.getRandomValues(new Uint8Array(16)),
    iv = crypto.getRandomValues(new Uint8Array(12));
  const content = {
    body: note.body,
    bodyDocument: note.bodyDocument,
    extra: note.extra,
    tasks: note.tasks,
    cover: note.cover,
  };
  const plain = new TextEncoder().encode(JSON.stringify(content));
  try {
    const ciphertext = await crypto.subtle.encrypt(
      {
        name: "AES-GCM",
        iv,
        additionalData: new TextEncoder().encode(`archive-note-v1:${note.id}`),
      },
      await key(password, salt),
      plain,
    );
    return {
      body: "",
      bodyDocument: null,
      extra: "",
      tasks: [],
      cover: "",
      locked: {
        version: 1,
        salt: b64(salt),
        iv: b64(iv),
        ciphertext: b64(new Uint8Array(ciphertext)),
      },
    };
  } finally {
    plain.fill(0);
  }
}
export async function unlockNote(note: Note, password: string): Promise<Note> {
  if (!note.locked) throw Error("잠긴 메모가 아닙니다.");
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: bytes(note.locked.iv),
        additionalData: new TextEncoder().encode(`archive-note-v1:${note.id}`),
      },
      await key(password, bytes(note.locked.salt)),
      bytes(note.locked.ciphertext),
    );
  } catch {
    throw Error("암호가 맞지 않거나 잠금 내용이 손상되었습니다.");
  }
  try {
    const content = JSON.parse(new TextDecoder().decode(plain));
    const result = {
      ...note,
      body: content.body,
      bodyDocument: content.bodyDocument ?? null,
      extra: content.extra,
      tasks: content.tasks,
      cover: content.cover ?? "",
      locked: undefined,
    };
    if (!isNote(result)) throw Error("잠금 내용 형식 오류");
    return result;
  } finally {
    new Uint8Array(plain).fill(0);
  }
}
