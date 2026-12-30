export interface PlayerPreferences {
  resume: boolean;
  autoNext: boolean;
  folderQueue: boolean;
  subScale: number;
  subPos: number;
  subCodepage: string;
  forceStyle: boolean;
}
export const defaultPlayerPreferences: PlayerPreferences = {
  resume: true,
  autoNext: true,
  folderQueue: true,
  subScale: 1,
  subPos: 100,
  subCodepage: "auto",
  forceStyle: false,
};
export const subtitleEncodings = [
  ["auto", "자동 감지"],
  ["utf-8", "UTF-8"],
  ["+cp949", "한국어 CP949"],
  ["+euc-kr", "한국어 EUC-KR"],
  ["+shift_jis", "일본어 Shift-JIS"],
  ["+gb18030", "중국어 간체 GB18030"],
  ["+big5", "중국어 번체 Big5"],
] as const;
export function playbackShortcut(
  e: Pick<
    KeyboardEvent,
    "code" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey"
  >,
): { action: string; value?: number } | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  switch (e.code) {
    case "Space":
      return { action: "pause" };
    case "ArrowRight":
      return { action: "seek-relative", value: e.shiftKey ? 30 : 5 };
    case "ArrowLeft":
      return { action: "seek-relative", value: e.shiftKey ? -30 : -5 };
    case "KeyF":
      return { action: "fullscreen" };
    case "KeyM":
      return { action: "mute" };
    case "KeyN":
      return { action: "next" };
    case "KeyP":
      return { action: "previous" };
    default:
      return null;
  }
}
export function reconnectMessage(
  report:
    | {
        cancelled?: boolean;
        linked?: number;
        remaining?: number;
        ambiguous?: number;
        limited?: boolean;
      }
    | null
    | undefined,
) {
  if (!report || report.cancelled) return "";
  return `${report.linked ?? 0}개 다시 연결${report.remaining === undefined ? "" : ` · ${report.remaining}개 누락`}${report.ambiguous ? ` · ${report.ambiguous}개는 후보가 여러 개여서 직접 선택해야 합니다.` : ""}${report.limited ? " · 검색 범위를 모두 확인하지 못했습니다. 더 작은 폴더에서 다시 검색하거나 파일을 직접 연결하세요." : ""}`;
}
