import { useEffect, useRef, useState } from "react";
import { flushData, getDataStatus } from "../../core/data-store";
import { repository } from "../../core/repository";
import { parseBackup, type Note } from "../../lib/model";
import { importNotes } from "../../lib/store";

const maxBackupBytes = 20 * 1024 * 1024;
type RestorePreview = { notes: Note[]; epoch: string };

function isReadyFor(epoch: string) {
  const status = getDataStatus();
  return status.ready && status.epoch === epoch && repository.session().epoch === epoch;
}

const accountChanged = "계정이 변경되었습니다. 메모 백업 파일을 다시 선택해 주세요.";

export function useNoteBackupRestore(notice: (message: string) => void) {
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [restoring, setRestoring] = useState(false);
  const request = useRef(0);
  const saving = useRef(false);

  useEffect(() => () => { request.current++; }, []);

  async function readBackup(file?: File) {
    if (!file || saving.current) return;
    const selected = ++request.current;
    const { epoch } = repository.session();
    setPreview(null);
    if (!isReadyFor(epoch)) {
      notice("메모 보관함이 준비된 뒤 다시 시도해 주세요.");
      return;
    }
    if (file.size > maxBackupBytes) {
      notice("20MB 이하의 메모 백업을 선택해 주세요.");
      return;
    }
    try {
      const text = await file.text();
      if (request.current === selected && isReadyFor(epoch))
        setPreview({ notes: parseBackup(text), epoch });
    } catch (error) {
      if (request.current === selected && isReadyFor(epoch)) notice((error as Error).message);
    }
  }

  async function confirmRestore() {
    if (!preview || saving.current) return;
    if (!isReadyFor(preview.epoch)) {
      setPreview(null);
      notice(accountChanged);
      return;
    }
    const selected = request.current;
    saving.current = true;
    setRestoring(true);
    try {
      importNotes(preview.notes);
      await flushData();
      if (request.current === selected && isReadyFor(preview.epoch)) {
        setPreview(null);
        notice("메모를 가져왔습니다.");
      }
    } catch (error) {
      if (request.current === selected && isReadyFor(preview.epoch)) notice(String(error));
    } finally {
      saving.current = false;
      if (request.current === selected) setRestoring(false);
    }
  }

  function close() {
    if (!saving.current) setPreview(null);
  }

  return { preview, restoring, readBackup, confirmRestore, close };
}
