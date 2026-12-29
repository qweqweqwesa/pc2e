import { Icon, type IconName } from "../components/Icon";
import { readPreference } from "../lib/appearance";
import { openUrl as openWorkflow } from "@tauri-apps/plugin-opener";
import { invoke as archiveInvoke } from "@tauri-apps/api/core";
import { useState as useInstallState } from "react";
function WindowsUpdate() {
  const [info, setInfo] = useInstallState("");
  const [opening, setOpening] = useInstallState(false);
  const workflow = import.meta.env.VITE_ARCHIVE_WORKFLOW;
  async function open(restore: boolean) {
    if (opening) return;
    setOpening(true);
    try {
      await archiveInvoke("manage_installation", { restore });
      setInfo(
        "설치 관리자에서 확인해 주세요. 앱이 종료되지 않으면 작업을 저장한 뒤 트레이에서도 종료하세요.",
      );
    } catch (e) {
      setInfo(String(e));
    } finally {
      setOpening(false);
    }
  }
  return (
    <details style={{ marginBlock: 14 }}>
      <summary style={{ cursor: "pointer" }}>
        앱 업데이트 및 복구 · 빌드 {import.meta.env.VITE_ARCHIVE_RUN || "개발"}
      </summary>
      <p>
        GitHub Actions에서 받은 ZIP을 풀고 ArchiveSetup.exe를 선택하세요.
        ArchiveSetup.sha256을 같은 폴더에 두세요.
      </p>
      <p>
        진행 중인 작업을 먼저 저장하세요. 복구 시 앱 실행 파일만 직전 버전으로
        바뀝니다.
      </p>
      <div className="home-heading">
        {workflow?.startsWith("https://github.com/") && (
          <button
            onClick={() =>
              void openWorkflow(workflow).catch((e) => setInfo(String(e)))
            }
          >
            GitHub 빌드 열기
          </button>
        )}
        <button disabled={opening} onClick={() => void open(false)}>
          업데이트 파일 선택
        </button>
        <button disabled={opening} onClick={() => void open(true)}>
          이전 버전 복구
        </button>
      </div>
      {info && <p role="status">{info}</p>}
    </details>
  );
}

import type { ModuleId } from "./OtherModules";
import "./home.css";

export type Page = ModuleId | "drive" | "share";
export const titles: Record<Page, string> = {
  drive: "드라이브",
  share: "파일 전송",
  music: "음악",
  media: "사진과 동영상",
  journal: "감상 기록",
  notes: "메모",
  calendar: "캘린더",
  arcade: "게임",
};
const hints: Record<Page, string> = {
  drive: "장소 검색과 모의 주행",
  share: "가까운 기기와 파일 공유",
  music: "음악 보관함과 재생 목록",
  media: "사진과 영상 모아보기",
  journal: "작품과 감상평 정리",
  notes: "아이디어와 할 일",
  calendar: "일정과 알림",
  arcade: "게임 보관함",
};
const lines = {
  home: "M3 11 12 3l9 8v10h-6v-7H9v7H3Z",
  share: "M3 7h17l-4-4M21 17H4l4 4",
};
const moduleSymbols: Record<Exclude<Page, "share"> | "manage", IconName> = {
  music: "music",
  media: "photos",
  calendar: "calendar",
  journal: "chart",
  notes: "note",
  arcade: "game",
  manage: "gear",
  drive: "safari",
};
export function HomeIcon({ id }: { id: Page | "manage" | "home" }) {
  if (id !== "home" && id !== "share") return <Icon name={moduleSymbols[id]} />;
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d={lines[id]} />
    </svg>
  );
}
export type Destination =
  | ModuleId
  | "packs"
  | "drive"
  | "share"
  | "manage"
  | "search"
  | "settings"
  | "new";
let pending: Destination | undefined;
export function takeDestination() {
  const selected = pending;
  pending = undefined;
  return selected;
}
export function StartupHome({
  retry,
  message,
  desktop,
}: {
  retry?: () => void;
  message: string;
  desktop: boolean;
}) {
  return (
    <div className="home-start">
      <Home
        order={Object.keys(titles) as Page[]}
        hidden={[]}
        desktop={desktop}
        warning={message}
        open={(id) => {
          pending = id;
          retry?.();
        }}
      />
    </div>
  );
}
export function Home({
  open,
  desktop,
  order,
  hidden,
  warning,
}: {
  open: (id: Destination) => void;
  desktop: boolean;
  order: Page[];
  hidden: Page[];
  warning?: string;
}) {
  const pages = order.filter(
    (id) => desktop || !(id === "drive" || id === "share"),
  );
  const recent = pages.find(
    (id) =>
      id === readPreference("navigation.recent", "") && !hidden.includes(id),
  );
  return (
    <main className="archive-home">
      <div className="home-inner">
        <header>
          <div>
            <time>
              {new Date().toLocaleDateString("ko-KR", {
                month: "long",
                day: "numeric",
                weekday: "long",
              })}
            </time>
            <h1>홈</h1>
          </div>
          <button
            className="home-action"
            onClick={() => open("settings")}
            aria-label="설정"
            title="설정 (Ctrl+,)"
          >
            <Icon name="gear" />
          </button>
          <button className="home-action primary" onClick={() => open("new")}>
            <Icon name="compose" />새 메모
          </button>
        </header>
        {warning && <p role="status">{warning}</p>}
        <button className="home-search" onClick={() => open("search")}>
          <Icon name="search" />
          통합 검색<kbd>Ctrl K</kbd>
        </button>
        <section aria-label="보관함">
          <div className="home-heading">
            <h2>보관함</h2>
            {recent && (
              <button className="continue-link" onClick={() => open(recent)}>
                <Icon name="recent" />
                {titles[recent]} 이어서 열기
              </button>
            )}
          </div>
          <div className="home-grid">
            {pages.map((id) => (
              <button key={id} data-module={id} onClick={() => open(id)}>
                <span className="home-art">
                  <HomeIcon id={id} />
                </span>
                <span className="home-caption">
                  <strong>{titles[id]}</strong>
                  <small>
                    {hidden.includes(id) ? "사이드바에서 숨김" : hints[id]}
                  </small>
                </span>
                <Icon name="forward" />
              </button>
            ))}
          </div>
        </section>
        <section aria-label="관리">
          <h2>관리</h2>
          <div className="home-options">
            <button className="home-manage" onClick={() => open("manage")}>
              <Icon name="sidebar" />
              <span>모듈 관리</span>
              <small>표시 순서와 절전 설정</small>
              <Icon name="forward" />
            </button>
            {desktop && (
              <button className="home-manage" onClick={() => open("packs")}>
                <Icon name="download" />
                <span>팩 관리</span>
                <small>지도와 기능 팩</small>
                <Icon name="forward" />
              </button>
            )}
          </div>
        </section>
        {desktop && <WindowsUpdate />}
      </div>
    </main>
  );
}
