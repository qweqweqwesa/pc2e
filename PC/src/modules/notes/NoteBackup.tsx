import { Modal } from "../../components/Controls";
import { SettingsGroup, SettingsRow } from "../../components/SettingsWindow";
import { getNotes } from "../../lib/store";
import { useNoteBackupRestore } from "./useNoteBackupRestore";

const backupInputID = "backup-file";

function exportBackup() {
  const exportedAt = new Date().toISOString();
  const json = JSON.stringify({ version: 1, exportedAt, notes: getNotes() }, null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `archive-notes-${exportedAt.slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function NoteBackupRestore({ notice }: { notice: (message: string) => void }) {
  const { preview, restoring, readBackup, confirmRestore, close } = useNoteBackupRestore(notice);

  return (
    <>
      <input
        id={backupInputID}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          void readBackup(file);
        }}
      />
      {preview && (
        <Modal title="메모 백업 가져오기" onClose={close}>
          <p>
            {preview.notes.length}개의 메모를 가져옵니다. 기존 메모는 유지하고, 같은
            메모는 더 최근에 수정된 내용을 사용합니다.
          </p>
          <footer>
            <button disabled={restoring} onClick={close}>취소</button>
            <button className="primary" disabled={restoring} onClick={() => void confirmRestore()}>가져오기</button>
          </footer>
        </Modal>
      )}
    </>
  );
}

export function NoteBackupSettings({ onOpenStorage }: { onOpenStorage: () => void }) {
  return (
    <div className="settings-pane">
      <SettingsGroup title="메모 백업">
        <SettingsRow title="내보내기" detail="현재 메모를 JSON 파일로 저장합니다.">
          <button className="secondary" onClick={exportBackup}>내보내기…</button>
        </SettingsRow>
        <SettingsRow title="가져오기" detail="선택한 백업을 확인한 뒤 반영합니다.">
          <button
            className="secondary"
            onClick={() => document.getElementById(backupInputID)?.click()}
          >
            가져오기…
          </button>
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title="전체 데이터">
        <SettingsRow title="보관함 백업 및 복구">
          <button className="secondary" onClick={onOpenStorage}>저장 공간 열기</button>
        </SettingsRow>
      </SettingsGroup>
    </div>
  );
}
