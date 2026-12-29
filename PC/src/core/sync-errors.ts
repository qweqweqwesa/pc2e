export function syncErrorCode(error: unknown): string {
  if (error && typeof error === "object" && "code" in error)
    return String(error.code).replace(/^firestore\//, "");
  return "";
}
export function retryableSyncError(error: unknown): boolean {
  return [
    "storage/retry-limit-exceeded",
    "storage/unknown",
    "unavailable",
    "deadline-exceeded",
    "aborted",
    "cancelled",
    "internal",
    "unknown",
  ].includes(syncErrorCode(error));
}
export function syncErrorMessage(error: unknown): string {
  const code = syncErrorCode(error);
  if (code === "resource-exhausted")
    return "Firestore 사용량 또는 처리 한도에 도달했습니다. 대기 기록은 유지됩니다. 사용량을 확인한 뒤 다시 시도하세요.";
  if (code === "storage/unauthorized")
    return "첨부 파일 서버 접근 권한이 없습니다. Storage 규칙 배포를 확인하세요. 로컬 원본은 유지됩니다.";
  if (code === "storage/unauthenticated")
    return "첨부 파일 전송을 위해 계정을 다시 연결하세요.";
  if (code === "storage/quota-exceeded")
    return "첨부 파일 서버의 사용 한도에 도달했습니다. 서버 설정을 확인하세요.";
  if (["storage/bucket-not-found", "storage/project-not-found"].includes(code))
    return "첨부 파일 서버가 준비되지 않았습니다. Firebase Storage 설정을 확인하세요.";
  if (code === "permission-denied")
    return "서버 접근 권한이 없습니다. 로그인 계정과 새 동기화 규칙 배포를 확인하세요.";
  if (code === "unauthenticated")
    return "로그인 검증이 만료되었습니다. 계정을 다시 연결하세요. 로컬 기록은 유지됩니다.";
  if (retryableSyncError(error))
    return `서버에 일시적으로 연결하지 못했습니다 (${code}). 전송 대기 기록은 유지됩니다.`;
  return error instanceof Error ? error.message : String(error);
}
