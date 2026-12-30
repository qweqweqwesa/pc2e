import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../lib/desktop";
import { repository, type StoredRecord } from "./repository";
import { playStatistics, type PlayStats } from "../lib/smart-playlist";
import type { PlaybackState } from "../lib/music-queue";
type History = {
  id: string;
  recordType?: string;
  playback?: PlaybackState;
  trackId?: string;
  playedAt?: string;
};
export function mergeHistoryStatistics(
  statistics: PlayStats,
  records: StoredRecord<History>[],
): PlayStats {
  const result: PlayStats = Object.assign(Object.create(null), statistics);
  for (const [id, extra] of Object.entries(
    playStatistics(records.map((record) => record.data)),
  )) {
    const old = result[id];
    result[id] = {
      count: Math.min(100000000, (old?.count ?? 0) + extra.count),
      lastPlayed:
        old && old.lastPlayed > extra.lastPlayed
          ? old.lastPlayed
          : extra.lastPlayed,
    };
  }
  return result;
}
export async function loadMusicHistory(): Promise<{
  record: StoredRecord<History> | null;
  statistics: PlayStats;
}> {
  const epoch = repository.session().epoch;
  if (isDesktop) {
    const result = await invoke<{
      record: StoredRecord<History> | null;
      statistics: PlayStats;
      legacy: StoredRecord<History>[];
    }>("core_music_history", { session: epoch });
    if (repository.session().epoch !== epoch)
      throw Error("보관함을 읽는 동안 계정이 변경되었습니다.");
    return {
      record:
        result.record?.data.recordType === "playback_state"
          ? result.record
          : null,
      statistics: mergeHistoryStatistics(result.statistics, result.legacy),
    };
  }
  const records = await repository.list<History>("play_history");
  return {
    record:
      records.find(
        (record) =>
          record.id === "player-state-v1" &&
          record.data.recordType === "playback_state",
      ) ?? null,
    statistics: playStatistics(records.map((record) => record.data)),
  };
}
