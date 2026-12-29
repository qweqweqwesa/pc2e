import {
  audioSettings,
  defaultAudioSettings,
  type AudioSettings,
} from "./music-audio.ts";
export interface QueueEntry {
  id: string;
  trackId: string;
}
export interface PlaybackState {
  entries: QueueEntry[];
  shuffleOrder?: string[];
  index: number;
  position: number;
  shuffle: boolean;
  repeat: "off" | "all" | "one";
  volume: number;
  muted: boolean;
  audio: AudioSettings;
}
export const emptyPlayback = (): PlaybackState => ({
  entries: [],
  index: 0,
  position: 0,
  shuffle: false,
  repeat: "off",
  volume: 0.7,
  muted: false,
  audio: defaultAudioSettings(),
});
export function shuffleEntries<T>(entries: T[], random = Math.random): T[] {
  const result = [...entries];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
export function restorePlayback(raw: unknown, ids: Set<string>): PlaybackState {
  const fallback = emptyPlayback();
  if (!raw || typeof raw !== "object") return fallback;
  const s = raw as PlaybackState;
  const source = Array.isArray(s.entries) ? s.entries : [];
  const unique: QueueEntry[] = [];
  const queueIds = new Set<string>();
  const savedIndex = Number.isInteger(s.index) && s.index >= 0 && s.index < source.length ? s.index : 0;
  let before = 0;
  for (const [index, entry] of source.entries()) {
    if (!entry || typeof entry.id !== "string" || typeof entry.trackId !== "string" ||
        !ids.has(entry.trackId) || queueIds.has(entry.id)) continue;
    queueIds.add(entry.id);
    unique.push({ id: entry.id, trackId: entry.trackId });
    if (index < savedIndex) before++;
  }
  const oldEntry = source[savedIndex];
  const activeIndex = oldEntry ? unique.findIndex((e) => e.id === oldEntry.id && e.trackId === oldEntry.trackId) : -1;
  const index = activeIndex >= 0 ? activeIndex : Math.max(0, Math.min(before, unique.length - 1));
  const shuffleIds = new Set<string>();
  return {
    entries: unique,
    shuffleOrder: Array.isArray(s.shuffleOrder)
      ? s.shuffleOrder.filter((id) => typeof id === "string" && queueIds.has(id) && !shuffleIds.has(id) && !!shuffleIds.add(id))
      : unique.map(e => e.id),
    index,
    position:
      activeIndex >= 0 && Number.isFinite(s.position)
        ? Math.max(0, s.position)
        : 0,
    volume: Number.isFinite(s.volume)
      ? Math.max(0, Math.min(1, s.volume))
      : 0.7,
    muted: s.muted === true,
    audio: audioSettings(s.audio),
    shuffle: s.shuffle === true,
    repeat: ["off", "all", "one"].includes(s.repeat) ? s.repeat : "off",
  };
}
export function queueNext(
  s: PlaybackState,
  delta: number,
  ended = false,
): { index: number; stop: boolean } {
  if (!s.entries.length) return { index: 0, stop: true };
  if (ended && s.repeat === "one") return { index: s.index, stop: false };
  const next = s.index + delta;
  if (next >= s.entries.length)
    return s.repeat === "all"
      ? { index: 0, stop: false }
      : { index: s.index, stop: true };
  if (next < 0 && s.repeat === "all") return { index: s.entries.length - 1, stop: false };
  return { index: Math.max(0, next), stop: next < 0 };
}
export function moveEntry(
  entries: QueueEntry[],
  from: number,
  to: number,
): QueueEntry[] {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= entries.length ||
    to >= entries.length
  )
    return entries;
  const next = [...entries];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

export function toggleQueueShuffle(s:PlaybackState,random=Math.random):PlaybackState {
  const past=s.entries.slice(0,s.index+1),upcoming=s.entries.slice(s.index+1);
  if(!s.shuffle) return {...s,shuffle:true,shuffleOrder:s.entries.map(e=>e.id),entries:[...past,...shuffleEntries(upcoming,random)]};
  const byId=new Map(upcoming.map(e=>[e.id,e]));
  const ordered=[] as QueueEntry[];
  for(const id of [...(s.shuffleOrder??[]),...upcoming.map(e=>e.id)]){
    const entry=byId.get(id);if(entry){ordered.push(entry);byId.delete(id);}
  }
  return {...s,shuffle:false,entries:[...past,...ordered]};
}

export function insertQueueEntries(
  state: PlaybackState,
  added: QueueEntry[],
  next: boolean,
  beforeID?: string,
): PlaybackState {
  const { entries, index } = state;
  const target = beforeID ? entries.findIndex((entry) => entry.id === beforeID) : -1;
  if (beforeID && target <= index) return state;
  const insertAt = beforeID ? target : next && entries.length ? index + 1 : entries.length;

  const order = state.shuffleOrder ?? entries.map((entry) => entry.id);
  const orderTarget = beforeID ? order.indexOf(beforeID) : -1;
  const afterCurrent = Math.max(0, order.indexOf(entries[index]?.id) + 1);
  const orderIndex = orderTarget >= 0 ? orderTarget : next ? afterCurrent : order.length;
  return {
    ...state,
    entries: [...entries.slice(0, insertAt), ...added, ...entries.slice(insertAt)],
    shuffleOrder: [
      ...order.slice(0, orderIndex),
      ...added.map((entry) => entry.id),
      ...order.slice(orderIndex),
    ],
  };
}

export function reorderUpcoming(state: PlaybackState, fromID: string, toID: string): PlaybackState {
  const from = state.entries.findIndex((entry) => entry.id === fromID);
  const to = state.entries.findIndex((entry) => entry.id === toID);
  if (from <= state.index || to <= state.index) return state;
  const entries = moveEntry(state.entries, from, to);
  return { ...state, entries, shuffleOrder: entries.map((entry) => entry.id) };
}

export function removeUpcoming(state: PlaybackState, id: string): PlaybackState {
  if (state.entries.findIndex((entry) => entry.id === id) <= state.index) return state;
  return {
    ...state,
    entries: state.entries.filter((entry) => entry.id !== id),
    shuffleOrder: state.shuffleOrder?.filter((entryID) => entryID !== id),
  };
}

export function matchesUpcoming(state: PlaybackState, expected: readonly string[], currentID: string): boolean {
  return expected.length > 0 &&
    state.entries[state.index]?.id === currentID &&
    state.entries.length === state.index + 1 + expected.length &&
    expected.every((id, index) => state.entries[state.index + 1 + index].id === id);
}

export function clearUpcomingEntries(state: PlaybackState, expected: readonly string[], currentID: string): PlaybackState {
  if (!matchesUpcoming(state, expected, currentID)) return state;
  const entries = state.entries.slice(0, state.index + 1);
  const remaining = new Set(entries.map((entry) => entry.id));
  return { ...state, entries, shuffleOrder: state.shuffleOrder?.filter((id) => remaining.has(id)) };
}
