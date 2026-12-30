// Shared Firestore paths; no automatic data migration or conversion.
export const cloudCollections = {
  records: "recordOverrides",
  notes: "notes",
  noteFolders: "noteFolders",
  noteAttachments: "noteAttachments",
  calendarEvents: "calendarEvents",
  noteConflicts: "noteConflicts",
} as const;
export type CloudKind = keyof typeof cloudCollections;
export function cloudCollectionPath(uid: string, kind: CloudKind): string {
  if (!uid || uid.length > 128 || /[\/.\u0000-\u001f]/.test(uid))
    throw new Error("Firebase 사용자 식별자가 올바르지 않습니다.");
  if (!Object.hasOwn(cloudCollections, kind))
    throw new Error("지원하지 않는 클라우드 데이터 종류입니다.");
  return `users/${uid}/${cloudCollections[kind]}`;
}
