// Generated from PC/sync/contract.json. Edit the schema and regenerate.
export const syncContract = {
  "payloadBytes": 700000,
  "noteBodyLength": 350000,
  "noteTimePattern": "T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:[.][0-9]{1,9})?(?:Z|[+-](?:(?:0[0-9]|1[0-3]):[0-5][0-9]|14:00))",
  "noteHighlightColors": [
    "#b794d4",
    "#df92b4",
    "#e6a665",
    "#c4bd67",
    "#83b6d5"
  ],
  "journalKinds": [
    "책",
    "영화",
    "음악",
    "애니메이션",
    "게임",
    "만화",
    "드라마",
    "다큐멘터리",
    "기타"
  ],
  "journalStatuses": {
    "planned": "감상 예정",
    "active": "감상 중",
    "completed": "감상 완료",
    "paused": "잠시 중단",
    "dropped": "감상 중단",
    "unknown": "미지정"
  },
  "journalDateMin": "1900-01-01",
  "journalDateMax": "2199-12-31",
  "journalEpisodeLength": 100,
  "journalMemoLength": 10000,
  "journalTitleLength": 500,
  "journalCreatorLength": 500,
  "journalRatingMax": 5,
  "journalTagCount": 20,
  "journalTagLength": 40,
  "journalArtworkLength": 350000,
  "journalArtworkPattern": "data:image/jpeg;base64,[A-Za-z0-9+/]+=*",
  "journalStampPattern": "[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9][.][0-9]{3}Z",
  "journalInitialOrderPattern": "0:[0-9]{8}",
  "journalAddedOrderPattern": "1:[0-9T:.Z-]{24}:[A-Za-z0-9_-]{1,100}"
} as const;

export function matchesSyncPattern(value: string, pattern: string): boolean {
  return new RegExp("^" + pattern + "$").exec(value)?.[0] === value;
}

export function validNoteSettings(data: Record<string, unknown>): boolean {
  return (data.sort === "updatedAt" || data.sort === "createdAt" || data.sort === "title") &&
    (data.layout === "list" || data.layout === "gallery") &&
    typeof data.descending === "boolean";
}

export function validNoteFolder(data: Record<string, unknown>, validDay: (value: string) => boolean): boolean {
  return typeof data.title === "string" && data.title.trim().length > 0 && data.title.length <= 200 &&
    (data.type === "folder" || data.type === "smart") &&
    Array.isArray(data.tags) && data.tags.length <= 64 && data.tags.every((item) => typeof item === "string" && item.length > 0 && item.length <= 64) &&
    (data.match === "all" || data.match === "any") &&
    (data.parentId === undefined || typeof data.parentId === "string") &&
    (data.favorites === undefined || typeof data.favorites === "boolean") &&
    (data.checklist === undefined || typeof data.checklist === "boolean") &&
    (data.updatedAfter === undefined || (data.updatedAfter === "" || (typeof data.updatedAfter === "string" && validDay(data.updatedAfter))));
}

export function validJournalFields(data: Record<string, unknown>): boolean {
  return typeof data.title === "string" &&
    typeof data.kind === "string" &&
    typeof data.rating === "number" &&
    (data.episodes === undefined || typeof data.episodes === "string") &&
    (data.ova === undefined || typeof data.ova === "string") &&
    (data.oad === undefined || typeof data.oad === "string") &&
    (data.sp === undefined || typeof data.sp === "string") &&
    (data.memo === undefined || typeof data.memo === "string") &&
    (data.addedAt === undefined || typeof data.addedAt === "string") &&
    (data.updatedAt === undefined || typeof data.updatedAt === "string") &&
    (data.orderKey === undefined || typeof data.orderKey === "string") &&
    (data.creator === undefined || typeof data.creator === "string") &&
    (data.status === undefined || typeof data.status === "string") &&
    (data.startDate === undefined || typeof data.startDate === "string") &&
    (data.completedDate === undefined || typeof data.completedDate === "string") &&
    (data.artwork === undefined || typeof data.artwork === "string") &&
    (data.review === undefined || typeof data.review === "string") &&
    (data.favorite === undefined || typeof data.favorite === "boolean") &&
    (data.deleted === undefined || typeof data.deleted === "boolean") &&
    (data.tags === undefined || Array.isArray(data.tags) && data.tags.every((item) => typeof item === "string")) &&
    (data.sourceNumber === undefined || typeof data.sourceNumber === "number");
}
