import { useRef, useState } from "react";
import { Modal } from "../components/Controls";
import { previewCloudReset, resetCloudData, cloudResetFailure, type CloudResetPreview } from "./cloud-reset";
export function CloudResetPanel({onClose, storageOnly = false}: {onClose: () => void; storageOnly?: boolean}) {
  const [includeStorage, setIncludeStorage] = useState(false);
  const [preview, setPreview] = useState<CloudResetPreview>();
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const running = useRef(false);
  const work = async (action: () => Promise<void>) => {
    if (running.current) return; running.current=true;setBusy(true);setError("");
    try {await action();} catch(error) {setStatus("");setError(cloudResetFailure(error));} finally {running.current=false;setBusy(false);}
  };
  return <Modal title={storageOnly ? "이전 Cloud Storage 파일 정리" : "Firebase 초기화"} onClose={() => {if(!running.current) onClose();}}>
    {storageOnly ? <p>현재 로그인한 계정의 Storage 파일을 영구 삭제합니다. 이 모드는 이전 Cloud Storage 버킷만 정리합니다. 현재 메모 첨부는 Firestore에 저장됩니다.</p> : <>
      <p>현재 Google 계정의 서버 기록을 영구 삭제합니다. Google 로그인 계정 자체와 이 기기의 메모·음악 원본은 유지합니다.</p>
      <p>메모·감상기록·일정과 Firestore에 저장된 첨부 파일 조각을 포함해 앱의 서버 데이터를 삭제합니다.</p>
    </>}
    <p>다른 기기에서도 먼저 동기화를 중지하세요. 로컬 기록은 남으므로 동기화를 다시 켜면 서버에 올라갈 수 있습니다.</p>
    {!storageOnly && <label><input type="checkbox" checked={includeStorage} disabled={busy} onChange={e => {setIncludeStorage(e.target.checked);setPreview(undefined);setConfirmation("");}} />접근 가능한 이전 Cloud Storage 버킷도 정리</label>}
    <button disabled={busy} onClick={() => void work(async () => {setPreview(undefined);setConfirmation("");setStatus("삭제 대상 확인 중…");const value=await previewCloudReset(includeStorage,storageOnly);setPreview(value);setStatus("");})}>{attempted ? "남은 항목 다시 확인" : "삭제 대상 확인"}</button>
    {preview && <>
      <p>확인 시점: {storageOnly ? `Storage 파일 ${preview.files}개` : `서버 문서 ${preview.documents}개${includeStorage ? ` · Storage 파일 ${preview.files}개` : ""}`}</p>
      {preview.storageError && <p role="alert">{preview.storageError}{!storageOnly && " Firestore만 정리하려면 위 선택을 해제하고 다시 확인하세요."}</p>}
      <label>계속하려면 ‘삭제’를 입력하세요<input value={confirmation} disabled={busy} onChange={e => setConfirmation(e.target.value)} autoComplete="off" /></label>
      <button className="danger" disabled={busy || confirmation !== "삭제" || ((includeStorage || storageOnly) && !!preview.storageError)} onClick={() => void work(async () => {
        setAttempted(true);setPreview(undefined);setConfirmation("");setStatus(storageOnly ? "동기화를 중지하고 Storage 파일을 삭제합니다…" : "동기화를 중지하고 서버 데이터를 삭제합니다…");
        const result=await resetCloudData(preview,includeStorage,setStatus);
        setStatus(storageOnly ? `초기화 완료: Storage 파일 ${result.files}개 삭제. 메모 문서와 기기 파일은 유지하며 동기화는 중지 상태입니다.` : `삭제 완료: 서버 문서 ${result.documents}개, Storage 파일 ${result.files}개. 이 기기의 동기화는 중지 상태로 유지합니다.`);
      })}>{storageOnly ? "내 Storage 파일 영구 삭제" : "내 서버 데이터 영구 삭제"}</button>
    </>}
    {status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
    {storageOnly && <p className="muted">Cloud Storage에 접근할 수 있는 프로젝트에서 사용할 수 있습니다.</p>}
    <footer><button disabled={busy} onClick={onClose}>닫기</button></footer>
  </Modal>;
}
