import { TAG_FIELDS, runTagAction, type TagFields } from "./tag-tools.ts";
export type ActionKind =
  | "replace"
  | "regex"
  | "upper"
  | "lower"
  | "title"
  | "trim"
  | "remove"
  | "format"
  | "number";
export interface GroupAction {
  field: string;
  kind: ActionKind;
  enabled: boolean;
  find?: string;
  value?: string;
  ignoreCase?: boolean;
  start?: number;
  pad?: number;
}
export interface ActionGroup {
  id: string;
  name: string;
  actions: GroupAction[];
}
const kinds = [
  "replace",
  "regex",
  "upper",
  "lower",
  "title",
  "trim",
  "remove",
  "format",
  "number",
];
export function validateGroups(input: unknown): ActionGroup[] {
  if (
    !Array.isArray(input) ||
    input.length > 100 ||
    JSON.stringify(input).length > 256000
  )
    throw Error("액션 그룹은 100개·256KB까지 저장합니다.");
  if (new Set(input.map((g) => g?.id)).size !== input.length)
    throw Error("중복된 액션 그룹 ID");
  return input.map((g) => {
    if (
      !g ||
      typeof g.id !== "string" ||
      g.id.length > 100 ||
      typeof g.name !== "string" ||
      !g.name.trim() ||
      g.name.length > 120 ||
      !Array.isArray(g.actions) ||
      g.actions.length > 64
    )
      throw Error("액션 그룹 형식 오류");
    const actions = g.actions.map((a: GroupAction) => {
      if (
        !a ||
        !kinds.includes(a.kind) ||
        (!Object.hasOwn(TAG_FIELDS, a.field) && a.field !== "_ALL") ||
        typeof a.enabled !== "boolean" ||
        [a.find, a.value].some(
          (v) => v !== undefined && (typeof v !== "string" || v.length > 4000),
        )
      )
        throw Error("액션 형식 오류");
      if (["format", "number"].includes(a.kind) && a.field === "_ALL")
        throw Error("값 조합·번호는 태그 하나를 선택하세요.");
      if (
        a.kind === "number" &&
        (!Number.isInteger(a.start) ||
          a.start! < 1 ||
          a.start! > 9999 ||
          !Number.isInteger(a.pad) ||
          a.pad! < 1 ||
          a.pad! > 6)
      )
        throw Error("번호 설정 오류");
      if (a.ignoreCase !== undefined && typeof a.ignoreCase !== "boolean")
        throw Error("대소문자 설정 오류");
      return { ...a };
    });
    return { id: g.id, name: g.name, actions };
  });
}
export function runGroup(
  fields: TagFields,
  actions: GroupAction[],
  index: number,
): TagFields {
  validateGroups([{ id: "run", name: "run", actions }]);
  let next = { ...fields };
  for (const a of actions) {
    if (!a.enabled) continue;
    const keys = a.field === "_ALL" ? Object.keys(TAG_FIELDS) : [a.field];
    for (const key of keys) {
      const old = next[key] ?? "";
      let value = old;
      if (a.kind === "remove") {
        delete next[key];
        continue;
      } else if (a.kind === "format") {
        value = (a.value ?? "").replace(/%([A-Z]+)%/gi, (_, k) => {
          const aliases: Record<string, string> = {
            YEAR: "DATE",
            TRACK: "TRACKNUMBER",
            DISC: "DISCNUMBER",
          };
          k = k.toUpperCase();
          k = aliases[k] ?? k;
          if (!Object.hasOwn(TAG_FIELDS, k))
            throw Error(`지원하지 않는 태그: ${k}`);
          return next[k] ?? "";
        });
      } else if (a.kind === "number") {
        value = String((a.start ?? 1) + index).padStart(a.pad ?? 1, "0");
      } else if (a.kind === "regex") {
        if (!a.find) throw Error("정규식을 입력하세요.");
        value = old.replace(
          new RegExp(a.find, a.ignoreCase ? "giu" : "gu"),
          a.value ?? "",
        );
      } else if (a.kind === "replace" && a.ignoreCase) {
        if (!a.find) throw Error("찾을 문자열을 입력하세요.");
        value = old.replace(
          new RegExp(a.find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"),
          () => a.value ?? "",
        );
      } else {
        value = runTagAction(
          { [key]: old },
          {
            field: key,
            kind: a.kind as "trim",
            find: a.find,
            replace: a.value,
          },
        )[key];
      }
      if (value.length > (key === "LYRICS" ? 100000 : 4000))
        throw Error(`결과 길이 초과: ${key}`);
      next[key] = value;
    }
  }
  return next;
}
