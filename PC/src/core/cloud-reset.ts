import { createFirebaseAuth } from "./firebase";
import { repository } from "./repository";
import { disableSavedSync } from "./firebase-account";
import { resetPaths, deleteCloudPages } from "./cloud-reset-plan";
import { awaitCloudSends } from "./cloud-sync";
import { beginCloudMaintenance } from "./cloud-maintenance";
import { syncErrorCode } from "./sync-errors";
export interface CloudResetPreview { uid: string; epoch: string; documents: number; files: number; storageError: string; storageOnly: boolean; includeStorage: boolean }
export function cloudResetFailure(error: unknown) {
  const code = syncErrorCode(error);
  if (["resource-exhausted", "storage/quota-exceeded"].includes(code))
    return "Firebase 사용 한도에 도달했습니다. 한도가 풀린 뒤 남은 항목을 다시 확인하세요.";
  if (["unauthenticated", "storage/unauthenticated"].includes(code))
    return "로그인이 만료됐습니다. 계정을 다시 연결하고 남은 항목을 확인하세요.";
  if (["unavailable", "deadline-exceeded", "storage/retry-limit-exceeded"].includes(code))
    return "Firebase 연결이 끊겼거나 응답 시간이 초과됐습니다. 연결을 확인한 뒤 남은 항목을 다시 확인하세요.";
  if (code === "storage/bucket-not-found" || code === "storage/no-default-bucket")
    return "이 프로젝트의 기존 Cloud Storage 버킷에 접근할 수 없습니다. Firestore 초기화는 별도로 실행할 수 있습니다.";
  if (code === "storage/unauthorized")
    return "Cloud Storage 조회·삭제 권한을 확인하세요. Cloud Storage에 접근할 수 없는 프로젝트에서도 Firestore 초기화는 별도로 실행할 수 있습니다.";
  if (code.includes("permission") || code.includes("unauthorized")) return "Firebase 규칙이 조회·삭제를 허용하지 않습니다. 동봉한 Firestore·Storage 규칙을 Firebase 콘솔에 적용해야 합니다.";
  return error instanceof Error ? error.message : typeof error === "string" ? error : "클라우드 정리에 실패했습니다.";
}
async function owner(expected?: CloudResetPreview) {
  const auth = await createFirebaseAuth(), session = repository.session(), uid = auth.currentUser?.uid;
  if (!uid || uid !== session.uid || (expected && (expected.uid !== uid || expected.epoch !== session.epoch))) throw Error("로그인 계정이 변경되었습니다. 삭제 대상을 다시 확인하세요.");
  resetPaths(uid, true);
  const guard = () => { if (auth.currentUser?.uid !== uid || repository.session().uid !== uid || repository.session().epoch !== session.epoch) throw Error("계정 연결이 변경되어 삭제를 중단했습니다."); };
  return {auth, uid, epoch: session.epoch, guard};
}
async function storageInventory(auth: import("firebase/auth").Auth, uid: string, guard: () => void) {
  const {getStorage, ref, list} = await import("firebase/storage");
  const storage = getStorage(auth.app);
  storage.maxOperationRetryTime = 15_000;
  const root = `users/${uid}`;
  const folders = [ref(storage, root)];
  const visited = new Set([root]);
  const files = new Map<string, ReturnType<typeof ref>>();
  for (const folder of folders) {
    const prefix = folder.fullPath + "/";
    const tokens = new Set<string>();
    let pageToken: string | undefined;
    do {
      guard();
      const page = await list(folder, { maxResults: 100, ...(pageToken ? { pageToken } : {}) });
      guard();
      for (const child of page.prefixes) {
        if (!child.fullPath.startsWith(prefix) || child.fullPath.length === prefix.length)
          throw Error("Storage 계정 경로 오류");
        if (visited.has(child.fullPath)) continue;
        visited.add(child.fullPath);
        if (visited.size > 10_000) throw Error("Storage 폴더 수 제한을 넘었습니다.");
        folders.push(child);
      }
      for (const item of page.items) {
        if (!item.fullPath.startsWith(prefix) || item.fullPath.length === prefix.length)
          throw Error("Storage 계정 경로 오류");
        files.set(item.fullPath, item);
        if (files.size > 100_000) throw Error("Storage 파일 수 제한을 넘었습니다.");
      }
      pageToken = page.nextPageToken;
      if (pageToken && tokens.has(pageToken)) throw Error("Storage 목록 페이지가 반복됩니다.");
      if (pageToken) tokens.add(pageToken);
    } while (pageToken);
  }
  return files;
}
const cloudIdleTimeout = "기존 전송이 아직 끝나지 않았습니다. 연결을 확인한 뒤 다시 시도하세요.";
const cloudReadTimeout = "서버 목록 조회 시간이 초과됐습니다. 연결을 확인한 뒤 다시 시도하세요.";
// Only use a deadline before sending deletes or around read-only operations.
async function withDeadline<T>(job: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      job,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(message)), 20_000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export async function previewCloudReset(includeStorage: boolean, storageOnly = false): Promise<CloudResetPreview> {
  const {auth, uid, epoch, guard} = await owner();
  let documents = 0, files = 0, storageError = "";
  if (!storageOnly) {
    const {getFirestore, collection, getCountFromServer} = await import("firebase/firestore");
    const db = getFirestore(auth.app);
    for (const path of resetPaths(uid)) {guard(); const result = await withDeadline(getCountFromServer(collection(db, path)), cloudReadTimeout); guard(); documents += result.data().count;}
  }
  if (includeStorage || storageOnly) {try { files = (await storageInventory(auth, uid, guard)).size; } catch (error) {storageError = cloudResetFailure(error);}}
  guard();
  return {uid, epoch, documents, files, storageError, storageOnly, includeStorage: includeStorage || storageOnly};
}
export async function resetCloudData(preview: CloudResetPreview, includeStorage: boolean, progress: (message: string) => void) {
  const end = beginCloudMaintenance();
  let documents = 0, files = 0, paused = false;
  let phase = "계정과 삭제 대상 확인";
  const step = (label: string) => {
    phase = label;
    progress(`${label} 중… · 기록 ${documents}개, 파일 ${files}개 정리`);
  };
  try {
    const {auth, uid, guard} = await owner(preview);
    const removeStorage = includeStorage || preview.storageOnly;
    if (preview.includeStorage !== removeStorage) throw Error("삭제 범위가 변경되었습니다. 대상을 다시 확인하세요.");
    if (removeStorage && preview.storageError) throw Error(preview.storageError);

    step("동기화 중지");
    await disableSavedSync(); paused = true; guard();
    // An in-flight sync commit must finish before the cleanup can delete its records.
    step("기존 전송 종료 대기");
    await withDeadline(awaitCloudSends(uid), cloudIdleTimeout); guard();

    let inventory: Awaited<ReturnType<typeof storageInventory>> | undefined;
    if (removeStorage) {
      step("Storage 목록 확인");
      inventory = await storageInventory(auth, uid, guard);
    }
    let verifyDocuments: (() => Promise<void>) | undefined;
    if (!preview.storageOnly) {
      const {getFirestore, collection, getDocsFromServer, query, limit, runTransaction, doc, waitForPendingWrites} = await import("firebase/firestore");
      const db = getFirestore(auth.app);
      await withDeadline(waitForPendingWrites(db), cloudIdleTimeout); guard();
      const paths = resetPaths(uid);
      await deleteCloudPages(paths, {
        async list(path) {
          step(`Firestore 목록 확인 (${path.split("/").at(-1)})`);
          const pageSize = path.endsWith("/desktopV2Files") ? 20 : 100;
          const page = await withDeadline(getDocsFromServer(query(collection(db, path), limit(pageSize))), cloudReadTimeout);
          return page.docs.map(value => value.id);
        },
        async remove(path, ids) {
          step(`Firestore 삭제 (${path.split("/").at(-1)})`);
          // Transactions fail offline instead of queuing an unconfirmed deletion.
          await runTransaction(db, async transaction => {
            guard();
            for (const id of ids) transaction.delete(doc(db, path, id));
          }, { maxAttempts: 3 });
        },
      }, guard, count => {documents=count;progress(`Firestore 기록 ${count}개 삭제`);});

      verifyDocuments = async () => {
        step("Firestore 잔여 데이터 확인");
        for (const path of paths) {
          guard();
          const page = await withDeadline(getDocsFromServer(query(collection(db, path), limit(1))), cloudReadTimeout);
          guard();
          if (page.docs.length)
            throw Error("Firestore에 기록이 남아 있습니다. 다른 기기의 동기화를 중지한 뒤 남은 항목을 다시 확인하세요.");
        }
      };
    }
    if (inventory) {
      step("Storage 파일 삭제");
      const {deleteObject} = await import("firebase/storage");
      for (const item of inventory.values()) {
        guard();
        try { await deleteObject(item); }
        catch (error) { if (syncErrorCode(error) !== "storage/object-not-found") throw error; }
        files++;
        progress(`Storage 파일 ${files}개 정리`);
        guard();
      }
      step("Storage 잔여 파일 확인");
      const remaining = (await storageInventory(auth, uid, guard)).size;
      if (remaining) throw Error(`Storage 파일이 ${remaining}개 남았습니다. 다른 기기의 동기화를 중지한 뒤 다시 확인하세요.`);
    }
    await verifyDocuments?.();
    guard();
    return {documents, files};
  } catch (error) {
    const state = paused ? "이 PC의 동기화는 중지 상태입니다." : "동기화 중지 상태를 확인하세요.";
    throw Error(`${phase} 단계에서 중단됐습니다. ${cloudResetFailure(error)} 서버에서 확인한 정리 수는 기록 ${documents}개, 파일 ${files}개입니다. ${state}`);
  } finally {end();}
}
