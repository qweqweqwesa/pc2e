export const resetCollections = ["desktopV2", "desktopV2Files", "musicBridge", "recordOverrides", "notes", "noteFolders", "noteAttachments", "noteConflicts", "calendarEvents"] as const;
export function resetPaths(uid: string, storageOnly = false) {
  if (!uid || uid.length > 128 || /[/.\u0000-\u001f]/.test(uid)) throw Error("계정 식별자 오류");
  if (storageOnly) return [];
  return resetCollections.map(name => `users/${uid}/${name}`);
}
export async function deleteCloudPages(
  paths: string[],
  transport: { list(path: string): Promise<string[]>; remove(path: string, ids: string[]): Promise<void> },
  guard: () => void,
  progress: (count: number) => void,
) {
  let count = 0;
  for (const path of paths) {
    const removed = new Set<string>();
    for (;;) {
      guard();
      const ids = await transport.list(path);
      guard();
      if (!ids.length) break;
      if (ids.length > 100 || new Set(ids).size !== ids.length ||
          ids.some(id => !id || id === "." || id === ".." || id.includes("/")))
        throw Error("삭제 대상 형식 오류");
      if (ids.some(id => removed.has(id)))
        throw Error("정리한 서버 기록이 다시 나타났습니다. 다른 기기의 동기화를 중지한 뒤 다시 확인하세요.");
      if (count + ids.length > 100_000)
        throw Error("삭제 한도를 넘었습니다. 남은 항목을 다시 확인하세요.");
      await transport.remove(path, ids);
      for (const id of ids) removed.add(id);
      count += ids.length;
      progress(count);
      guard();
    }
  }
  return count;
}
