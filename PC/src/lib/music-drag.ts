import {repository} from "../core/repository";
export const MUSIC_DRAG_TYPE = "application/x-archive-music-tracks";
export interface MusicDrag {
  ids: string[];
  session: string;
  playlistId?: string;
  indices?: number[];
}
export function hasMusicDrag(data: DataTransfer) { return data.types.includes(MUSIC_DRAG_TYPE); }
export function writeMusicDrag(data: DataTransfer, ids: string[], origin?: {playlistId: string; indices: number[]}) {
  if (!ids.length || ids.length > 10000) return false;
  data.effectAllowed = "copyMove";
  data.setData(MUSIC_DRAG_TYPE, JSON.stringify({ids, session: repository.session().epoch, ...origin}));
  return true;
}
export function readMusicDrag(data: DataTransfer): MusicDrag | null {
  const raw = data.getData(MUSIC_DRAG_TYPE);
  if (!raw || raw.length > 2000000) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return null;
    const v = value as Partial<MusicDrag>;
    if (v.session !== repository.session().epoch || !Array.isArray(v.ids) || !v.ids.length || v.ids.length > 10000 ||
        !v.ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 200)) return null;
    if (v.playlistId !== undefined && (typeof v.playlistId !== "string" || v.playlistId.length > 200)) return null;
    if (v.indices !== undefined && (!Array.isArray(v.indices) || v.indices.length !== v.ids.length ||
        !v.indices.every(i => Number.isSafeInteger(i) && i >= 0) || new Set(v.indices).size !== v.indices.length)) return null;
    return v as MusicDrag;
  } catch { return null; }
}
