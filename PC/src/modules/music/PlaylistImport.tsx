import { Modal } from "../../components/Controls";
import type { PlaylistPreview } from "./usePlaylistImport";

export function PlaylistImportDialog({
  preview, busy, onClose, onConfirm,
}: {
  preview: PlaylistPreview;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal title="플레이리스트 가져오기" onClose={() => { if (!busy) onClose(); }}>
      <p>{preview.name} · {preview.smart ? "스마트 조건 가져오기" : `연결된 곡 ${preview.trackIds.length}개`}</p>
      {!preview.smart && preview.missing > 0 && (
        <p>찾지 못했거나 후보가 여러 개인 곡 {preview.missing}개는 제외합니다.</p>
      )}
      <footer>
        <button disabled={busy} onClick={onClose}>취소</button>
        <button className="primary" disabled={busy} onClick={onConfirm}>가져오기</button>
      </footer>
    </Modal>
  );
}
