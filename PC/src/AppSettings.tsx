import { lazy, useState } from "react";
import {
  useNotePreferences,
  setNotePreferences,
} from "./lib/note-organization";
import { NoteBackupSettings } from "./modules/notes/NoteBackup";
import { repository } from "./core/repository";
import type { useMusic } from "./modules/Music";
import { readPreference, savePreference, type Theme } from "./lib/appearance";
import {
  SettingsWindow,
  SettingsGroup,
  SettingsRow,
  type SettingsPage,
} from "./components/SettingsWindow";
import { useNoteSpellcheck, setNoteSpellcheck } from "./lib/note-input";
import appPackage from "../package.json";
const EngineDownloads = lazy(() =>
  import("./components/EngineDownloads").then((m) => ({
    default: m.EngineDownloads,
  })),
);
const AudioSettingsDialog = lazy(() =>
  import("./modules/music/AudioSettingsDialog").then((m) => ({
    default: m.AudioSettingsDialog,
  })),
);
const MusicStorageDialog = lazy(() =>
  import("./modules/music/MusicStorageDialog").then((m) => ({
    default: m.MusicStorageDialog,
  })),
);
const StoragePanel = lazy(() =>
  import("./core/StoragePanel").then((m) => ({ default: m.StoragePanel })),
);
const JournalSettingsPanel = lazy(() =>
  import("./core/JournalSettingsPanel").then((m) => ({
    default: m.JournalSettingsPanel,
  })),
);
const AccountPanel = lazy(() =>
  import("./core/AccountPanel").then((m) => ({ default: m.AccountPanel })),
);
export function AppSettings({
  settingsPage,
  onClose,
  music,
  musicLibraryScope,
  setMusicLibraryScope,
  epoch,
  notice,
  onFolder,
  onAttachments,
  theme,
  setTheme,
}: {
  settingsPage: SettingsPage;
  onClose: () => void;
  music: ReturnType<typeof useMusic>;
  musicLibraryScope: string;
  setMusicLibraryScope: (v: string) => void;
  epoch: string;
  notice: (message: string) => void;
  onFolder: () => void;
  onAttachments: (epoch: string) => void;
  theme: Theme;
  setTheme: (value: Theme) => void;
}) {
  const notePreferences = useNotePreferences();
  const spellcheck = useNoteSpellcheck();
  const [startup, setStartup] = useState(() =>
    readPreference("startup", "last"),
  );
  function save(key: string, value: string) {
    if (!savePreference(key, value))
      notice("변경 사항을 다음 실행까지 저장할 수 없습니다.");
  }
  return (
    <SettingsWindow
      initialPage={settingsPage}
      onClose={onClose}
      renderPage={(page, finish, navigateSettings) => {
        if (page === "account") return <AccountPanel onClose={finish} />;
        if (page === "journal")
          return <JournalSettingsPanel key={epoch} onClose={finish} />;
        if (page === "music")
          return (
            <MusicStorageDialog
              music={music}
              onClose={finish}
              viewLibraryId={musicLibraryScope}
              onViewLibraryChange={setMusicLibraryScope}
            />
          );
        if (page === "sound")
          return <AudioSettingsDialog music={music} onClose={finish} />;
        if (page === "downloads") return <EngineDownloads onClose={finish} />;
        if (page === "data") return <StoragePanel onClose={finish} />;
        if (page === "notes")
          return (
            <div className="settings-pane">
              <SettingsGroup title="목록">
                <SettingsRow title="보기">
                  <select
                    aria-label="메모 보기"
                    value={notePreferences.layout}
                    onChange={(e) =>
                      setNotePreferences({
                        layout: e.target.value as "list" | "gallery",
                      })
                    }
                  >
                    <option value="list">목록</option>
                    <option value="gallery">갤러리</option>
                  </select>
                </SettingsRow>
                <SettingsRow title="정렬 기준">
                  <select
                    aria-label="메모 정렬 기준"
                    value={notePreferences.sort}
                    onChange={(e) =>
                      setNotePreferences({
                        sort: e.target.value as
                          "updatedAt" | "createdAt" | "title",
                      })
                    }
                  >
                    <option value="updatedAt">수정일</option>
                    <option value="createdAt">작성일</option>
                    <option value="title">제목</option>
                  </select>
                </SettingsRow>
                <SettingsRow title="내림차순">
                  <input
                    type="checkbox"
                    aria-label="메모 내림차순"
                    checked={notePreferences.descending}
                    onChange={(e) =>
                      setNotePreferences({ descending: e.target.checked })
                    }
                  />
                </SettingsRow>
              </SettingsGroup>
              <SettingsGroup title="입력">
                <SettingsRow
                  title="맞춤법 검사"
                  detail="기본값은 꺼짐입니다. 검사 표시는 Windows와 WebView의 언어 지원을 따르며 입력을 자동으로 바꾸지 않습니다."
                >
                  <input
                    type="checkbox"
                    aria-label="메모 맞춤법 검사"
                    checked={spellcheck}
                    onChange={(e) => {
                      try {
                        setNoteSpellcheck(e.target.checked);
                      } catch {
                        notice("입력 설정을 저장하지 못했습니다.");
                      }
                    }}
                  />
                </SettingsRow>
              </SettingsGroup>
              <SettingsGroup title="관리">
                <SettingsRow title="폴더 및 스마트 폴더">
                  <button className="secondary" onClick={onFolder}>
                    새 폴더…
                  </button>
                </SettingsRow>
                <SettingsRow title="첨부 파일">
                  <button
                    className="secondary"
                    onClick={() => onAttachments(repository.session().epoch)}
                  >
                    모든 첨부 파일 보기
                  </button>
                </SettingsRow>
              </SettingsGroup>
            </div>
          );
        if (page === "backup")
          return (
            <NoteBackupSettings
              onOpenStorage={() => navigateSettings("data")}
            />
          );
        return (
          <div className="settings-pane">
            <SettingsGroup title="아카이브">
              <SettingsRow title="버전">
                <span>{appPackage.version} · Windows</span>
              </SettingsRow>
              <SettingsRow title="시작 화면">
                <select
                  aria-label="시작 화면"
                  value={startup}
                  onChange={(e) => {
                    setStartup(e.target.value);
                    save("startup", e.target.value);
                  }}
                >
                  <option value="last">마지막으로 사용한 화면</option>
                  <option value="home">홈</option>
                  <option value="notes">메모</option>
                </select>
              </SettingsRow>
              <SettingsRow title="화면 모드">
                <select
                  aria-label="화면 모드"
                  value={theme}
                  onChange={(e) => {
                    setTheme(e.target.value as Theme);
                    save("appearance", e.target.value);
                  }}
                >
                  <option value="system">시스템 설정 따르기</option>
                  <option value="light">라이트</option>
                  <option value="dark">다크</option>
                </select>
              </SettingsRow>
            </SettingsGroup>
          </div>
        );
      }}
    />
  );
}
