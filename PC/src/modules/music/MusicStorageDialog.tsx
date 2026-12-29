import { MusicImportBar } from "./MusicImportBar";
import { MusicMaintenancePanel } from "./MusicMaintenancePanel";
import { useMusicCollections } from "../../core/music-collections";
import { CollectionSettings } from "./CollectionSettings";
import { SourceFolders } from "./SourceFolders";
import { useEffect, useState } from "react";
import { Modal } from "../../components/Controls";
import { isDesktop } from "../../lib/desktop";
import {
  getMusicLibrarySettings,
  type MusicLibrarySettings,
} from "../../core/music-storage";
import type { MusicState } from "../Music";
export function MusicStorageDialog({
  onClose,
  music,
  viewLibraryId = "all",
  onViewLibraryChange,
}: {
  onClose: () => void;
  music: MusicState;
  viewLibraryId?: string;
  onViewLibraryChange?: (id: string) => void;
}) {

  const [dropFiles, setDropFiles] = useState(false);
  const collections = useMusicCollections();
  const [settings, setSettings] = useState<MusicLibrarySettings | null>(null),
    [collectionBusy, setCollectionBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    if (!isDesktop) return;
    let active = true;
    void getMusicLibrarySettings()
      .then((s) => {
        if (active) setSettings(s);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, []);
  const path = settings?.roots.find(
    (r) => r.id === settings.activeRootId,
  )?.path;
  const displayPath = path?.startsWith("\\\\?\\UNC\\")
    ? "\\\\" + path.slice(8)
    : path?.startsWith("\\\\?\\")
      ? path.slice(4)
      : path;
  return (
    <Modal
      title="음악 보관함 설정"
      onClose={() => {
        if (!collectionBusy && !music.importing && !music.libraryBusy)
          onClose();
      }}
    >
      <fieldset
        className={`music-file-drop ${dropFiles ? "is-drag-over" : ""}`}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          const allowed =
            music.ready &&
            !music.importing &&
            !music.libraryBusy &&
            !collectionBusy;
          event.dataTransfer.dropEffect = allowed ? "copy" : "none";
          setDropFiles(allowed);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null))
            setDropFiles(false);
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          event.preventDefault();
          setDropFiles(false);
          if (
            !music.ready ||
            music.importing ||
            music.libraryBusy ||
            collectionBusy
          )
            return;
          void music.importFiles(Array.from(event.dataTransfer.files));
        }}
      >
        <legend>음악 가져오기</legend>
        <p>
          오디오 파일을 이곳으로 드래그하거나 선택해 보관함에 추가합니다. 기존
          파일은 덮어쓰지 않습니다. 폴더 연결은 원본을 복사하지 않아 저장 공간을 아낍니다.
        </p>
        <MusicImportBar music={music} disabled={collectionBusy} change={onViewLibraryChange} collection={viewLibraryId} preferences/>
        {music.importing && (
          <div className="music-import-status" role="status">
            <span>
              음악 가져오는 중 · {music.importProgress.done} /{" "}
              {music.importProgress.total}곡
            </span>
            <progress
              aria-label="음악 가져오기 진행률"
              value={music.importProgress.done}
              max={Math.max(1, music.importProgress.total)}
            />
            <button className="secondary" onClick={music.cancelImport}>
              가져오기 중단
            </button>
          </div>
        )}
        {music.importError && <p role="alert">{music.importError}</p>}
        {music.importMessage && <p role="status">{music.importMessage}</p>}
      </fieldset>
      {onViewLibraryChange && (
        <fieldset>
          <legend>음악 화면</legend>
          <label>
            표시할 보관함
            <select
              aria-label="표시할 음악 보관함"
              value={
                viewLibraryId === "all" ||
                collections.collections.some((c) => c.id === viewLibraryId)
                  ? viewLibraryId
                  : "all"
              }
              onChange={(event) => onViewLibraryChange(event.target.value)}
            >
              <option value="all">전체 음악</option>
              {collections.collections.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
      )}
      <MusicMaintenancePanel music={music} />
      <CollectionSettings music={music} onBusy={setCollectionBusy} />
      <SourceFolders music={music} />
      {isDesktop ? (
        <>
          <p>음악 파일을 복사해 보관할 폴더입니다.</p>
          <label>
            현재 저장 위치
            <input
              aria-label="현재 음악 저장 위치"
              value={displayPath || ""}
              readOnly
              placeholder={error ? "위치를 읽지 못했습니다." : "불러오는 중…"}
            />
          </label>
          <p>
            음악 사본은 Archive 안에 보관합니다. 외부 폴더는 원본을 읽을 때만
            사용합니다.
          </p>
          {music.importing && (
            <p role="status">음악을 지정된 보관 위치로 복사하고 있습니다.</p>
          )}
        </>
      ) : (
        <p>
          복사 없는 폴더 연결은 설치형 PC 앱에서 사용할 수 있습니다. 이 미리보기의
          음악은 브라우저 안에 저장됩니다.
        </p>
      )}
      <p>
        파일 정리: 앨범 아티스트 → 앨범 → 트랙 번호·곡명. 같은 이름의 파일은
        덮어쓰지 않고 별도로 보관합니다.
      </p>
      {error && <p role="alert">{error}</p>}
      <button
        className="primary"
        disabled={collectionBusy || music.importing || music.libraryBusy}
        onClick={onClose}
      >
        완료
      </button>
    </Modal>
  );
}
