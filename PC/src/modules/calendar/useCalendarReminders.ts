import { useEffect } from "react";
import { useDataStatus, useRecordList } from "../../core/data-store";
import { repository } from "../../core/repository";
import { addDays, calendarReminders, today, type CalendarEvent } from "../../lib/calendar";
import { isDesktop } from "../../lib/desktop";

const grace = 5 * 60_000;
export function useCalendarReminders(enabled: boolean, notice: (message: string) => void) {
  const [events] = useRecordList<CalendarEvent>("event");
  const { ready, epoch } = useDataStatus();
  useEffect(() => {
    if (!enabled || !ready || !events.some((event) =>
      (event.reminderMinutes ?? -1) >= 0 || Object.values(event.exceptions ?? {}).some(
        (exception) => !exception.cancelled && (exception.event?.reminderMinutes ?? -1) >= 0))) return;
    const session = repository.session();
    if (session.epoch !== epoch) return;
    const key = "archive.calendar.reminders.v1:" + (session.uid ?? "guest");
    let shown: Record<string, number> = {};
    try { shown = JSON.parse(localStorage.getItem(key) ?? "{}") ?? {}; } catch { /* private storage */ }
    let timer: number | undefined;
    let range = "";
    let pending: ReturnType<typeof calendarReminders> = [];
    const check = () => {
      clearTimeout(timer);
      if (repository.session().epoch !== epoch) return;
      const now = Date.now();
      const date = today();
      const signature = date + ":" + new Date().getTimezoneOffset();
      if (signature !== range) {
        range = signature;
        pending = calendarReminders(events, addDays(date, -1), addDays(date, 2));
      }
      shown = Object.fromEntries(Object.entries(shown).filter(([, at]) => now - at < 86_400_000));
      const due = pending.filter((item) => item.at <= now && item.at > now - grace && shown[item.key] !== item.at);
      if (due.length) {
        for (const item of due) shown[item.key] = item.at;
        try { localStorage.setItem(key, JSON.stringify(shown)); } catch { /* private storage */ }
        const more = due.length > 1 ? ` 외 ${due.length - 1}건` : "";
        notice("일정 알림 · " + due[0].title + more);
        if (isDesktop && !document.hasFocus()) {
          void import("@tauri-apps/api/window").then(({ getCurrentWindow, UserAttentionType }) =>
            repository.session().epoch === epoch
              ? getCurrentWindow().requestUserAttention(UserAttentionType.Informational) : undefined).catch(() => {});
        }
      }
      let next = now + 60_000;
      for (const item of pending) if (item.at > now) next = Math.min(next, item.at);
      timer = window.setTimeout(check, Math.max(100, next - now));
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [enabled, ready, epoch, events, notice]);
}
