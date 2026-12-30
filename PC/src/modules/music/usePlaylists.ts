import { useState } from "react";
import { beginExternalWrite } from "../../core/data-store";
import { repository, type StoredRecord } from "../../core/repository";
import { validSmart, type SmartPlaylist } from "../../lib/smart-playlist";

export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
  updatedAt: string;
  smart?: SmartPlaylist;
}

export function readPlaylists() {
  return repository.list<Playlist>("playlist");
}

function withAvailableTracks(record: StoredRecord<Playlist>, ids: Set<string>) {
  const trackIds = Array.isArray(record.data.trackIds)
    ? record.data.trackIds.filter((id) => ids.has(id))
    : [];
  return { ...record, data: { ...record.data, trackIds } };
}

export function usePlaylists(notice: (message: string) => void) {
  const [playlists, setPlaylists] = useState<StoredRecord<Playlist>[]>([]);

  function loadPlaylists(records: StoredRecord<Playlist>[], liveIds: Set<string>) {
    setPlaylists(records
      .map((record) => withAvailableTracks(record, liveIds))
      .filter((record) => typeof record.data.name === "string"));
  }

  function prunePlaylistTracks(liveIds: Set<string>) {
    setPlaylists((records) => records.map((record) => withAvailableTracks(record, liveIds)));
  }

  async function savePlaylist(data: Playlist, expected = 0) {
    if (data.smart && !validSmart(data.smart)) {
      notice("스마트 조건 형식이 올바르지 않습니다.");
      return null;
    }
    const finish = beginExternalWrite();
    try {
      const saved = await repository.put("playlist", data, expected);
      setPlaylists((lists) => [
        ...lists.filter((r) => r.id !== saved.id),
        saved,
      ]);
      return saved.id;
    } catch (e) {
      notice("플레이리스트를 저장하지 못했습니다. " + String(e));
      return null;
    } finally {
      finish();
    }
  }
  async function deletePlaylist(record: StoredRecord<Playlist>) {
    const finish = beginExternalWrite();
    try {
      await repository.remove("playlist", record.id, record.revision);
      setPlaylists((l) => l.filter((r) => r.id !== record.id));
      return true;
    } catch (e) {
      notice("플레이리스트를 삭제하지 못했습니다. " + String(e));
      return false;
    } finally {
      finish();
    }
  }

  return { playlists, loadPlaylists, prunePlaylistTracks, savePlaylist, deletePlaylist };
}
