import { Suspense, useMemo, useRef, useState, type ReactNode } from "react";
import { EmbeddedModalHost, Modal } from "./Controls";
import { Icon, type IconName } from "./Icon";
type SettingsPage =
  | "account" | "general" | "data" | "backup"
  | "notes" | "journal" | "music" | "sound" | "downloads";
export type { SettingsPage };
type SettingsSection = { id: SettingsPage; title: string; icon: IconName; keywords: string };
const settingsGroups = [
  { id: "account", sections: [
    { id: "account", title: "계정과 동기화", icon: "gear", keywords: "Google 구글 로그인 로그아웃 Firebase 초기화 클라우드 삭제 충돌 연결" },
  ] },
  { id: "system", title: "앱 관리", sections: [
    { id: "general", title: "일반", icon: "gear", keywords: "시작 화면 마지막 화면 메모 버전 앱 정보 테마 화면 모드 다크 라이트 밝게 어둡게 시스템" },
    { id: "data", title: "저장 공간", icon: "folder", keywords: "로컬 데이터 진단 SQLite 전체 백업 복원 복구 저장소" },
    { id: "backup", title: "메모 백업", icon: "restore", keywords: "JSON 내보내기 가져오기 복원 복구" },
  ] },
  { id: "features", title: "기능", sections: [
    { id: "notes", title: "메모", icon: "note", keywords: "보기 정렬 맞춤법 폴더 스마트 폴더 첨부" },
    { id: "journal", title: "오늘과 감상 결산", icon: "chart", keywords: "오늘 대시보드 추천 통계 감상기록 일정 메모 최근 재생 음악 표시" },
    { id: "music", title: "음악 보관함", icon: "music", keywords: "음악 가져오기 저장 위치 보관함 파일 폴더" },
    { id: "sound", title: "사운드", icon: "volume", keywords: "음악 출력 장치 이퀄라이저 EQ 음량 보정 ReplayGain" },
    { id: "downloads", title: "추가 기능", icon: "download", keywords: "영상 음악 변환 엔진 VLC 코덱 다운로드" },
  ] },
] satisfies { id: string; title?: string; sections: SettingsSection[] }[];
const settingsSections = settingsGroups.flatMap((group) => [...group.sections]);

export function SettingsWindow({
  initialPage,
  onClose,
  renderPage,
}: {
  initialPage: SettingsPage;
  onClose: () => void;
  renderPage: (page: SettingsPage, finish: () => void, navigate: (page: SettingsPage) => void) => ReactNode;
}) {
  const [page, setPage] = useState(initialPage),
    [query, setQuery] = useState("");
  const childClose = useRef<(() => void) | null>(null),
    pending = useRef<SettingsPage | "close" | null>(null);
  const host = useMemo(
    () => ({
      register(close: () => void) {
        childClose.current = close;
        return () => {
          if (childClose.current === close) childClose.current = null;
        };
      },
    }),
    [],
  );
  const finish = () => {
    const target = pending.current;
    pending.current = null;
    if (!target || target === "close") onClose();
    else setPage(target);
  };
  const request = (target: SettingsPage | "close") => {
    if (target === page) return;
    pending.current = target;
    if (childClose.current) childClose.current();
    else finish();
    // Current child guards are synchronous. A refused close must not leave a stale destination.
    pending.current = null;
  };
  const selected = settingsSections.find((s) => s.id === page)!;
  const terms = query.toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
  const matches = (section: SettingsSection) => {
    const text = `${section.title} ${section.keywords}`.toLocaleLowerCase();
    return terms.every((term) => text.includes(term));
  };
  const shown = settingsGroups
    .map((group) => ({ ...group, sections: group.sections.filter(matches) }))
    .filter((group) => group.sections.length > 0);
  return (
    <Modal
      title="설정"
      className="settings-window"
      onClose={() => request("close")}
    >
      <div className="settings-layout">
        <nav className="settings-navigation" aria-label="설정 카테고리">
          <label className="settings-search">
            <Icon name="search" />
            <input
              type="search"
              aria-label="설정 검색"
              placeholder="설정 검색"
            onKeyDown={(e)=>{
              if(e.nativeEvent.isComposing)return;
              if(e.key==="Escape" && query){e.preventDefault();e.stopPropagation();setQuery("");}
              if(e.key==="Enter" && terms.length && shown.length) {
                e.preventDefault();request(shown[0].sections[0].id);
              }
            }}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          {terms.length>0 && <button className="settings-clear" onClick={()=>setQuery("")}>모든 설정 보기</button>}
          {!terms.length && (
            <select className="settings-picker" aria-label="설정 항목" value={page}
              onChange={event => request(event.target.value as SettingsPage)}>
              {settingsSections.map(section =>
                <option key={section.id} value={section.id}>{section.title}</option>
              )}
            </select>
          )}
          {shown.map((group) => (
            <div className="settings-nav-group" key={group.id}>
              {"title" in group && !terms.length && <h3>{group.title}</h3>}
              {group.sections.map((section) => (
                <button
                  key={section.id}
                  className={`nav-item ${section.id === page ? "selected" : ""}`}
                  aria-current={section.id === page ? "page" : undefined}
                  onClick={() => request(section.id)}
                >
                  <Icon name={section.icon} />
                  <span>{section.title}</span>
                </button>
              ))}
            </div>
          ))}
          {!shown.length && <p className="muted">일치하는 설정이 없습니다.</p>}
        </nav>
        <div className="settings-content" key={page} role="region" aria-labelledby="settings-section-heading">
          <header className="settings-page-heading">

            <h2 id="settings-section-heading">{selected.title}</h2>
          </header>
          <EmbeddedModalHost.Provider value={host}>
            <Suspense
              fallback={
                <p className="music-status" role="status">
                  설정을 불러오는 중…
                </p>
              }
            >
              {renderPage(page, finish, request)}
            </Suspense>
          </EmbeddedModalHost.Provider>
        </div>
      </div>
    </Modal>
  );
}
export function SettingsGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-group">
      <h3>{title}</h3>
      <div className="settings-group-content">{children}</div>
    </section>
  );
}
export function SettingsRow({
  title,
  detail,
  children,
}: {
  title: string;
  detail?: string;
  children: ReactNode;
}) {
  return (
    <div className="settings-row">
      <div>
        <strong>{title}</strong>
        {detail && <p>{detail}</p>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}
