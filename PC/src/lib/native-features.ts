import { invoke } from "@tauri-apps/api/core";
import { today } from "./calendar.ts";
import { isDesktop } from "./desktop";
import { journalStatusFields, type JournalFields, type JournalStatus } from "./journal.ts";

export async function journalStatusChange(
  entry: Pick<JournalFields, "status" | "startDate" | "completedDate">,
  status: JournalStatus,
) {
  const day = today();
  // The browser preview has no Tauri host. An installed app always uses Rust.
  if (!isDesktop) return journalStatusFields(entry, status, day);
  const dayKey = (value: string) =>
    value === "" ? 0 : /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)
      ? Number(value.replaceAll("-", "")) : 0xffffffff;
  const completion = await invoke<number>("core_journal_completion", {
    wasCompleted: entry.status === "completed",
    isCompleted: status === "completed",
    hasDate: Boolean(entry.completedDate),
    startDay: dayKey(entry.startDate),
    today: dayKey(day),
  });
  switch (completion) {
    case 0: return { status, completedDate: "" };
    case 1: return { status, completedDate: entry.completedDate };
    case 2: return { status, completedDate: day };
    default: throw Error("감상 상태 변경 결과를 확인할 수 없습니다.");
  }
}

export function notePinTarget(total: number, pinned: number): Promise<boolean> {
  if (!isDesktop) return Promise.resolve(pinned < total);
  return invoke<boolean>("core_note_pin_target", { total, pinned });
}
