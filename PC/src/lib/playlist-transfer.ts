import { validSmart, type SmartPlaylist } from "./smart-playlist.ts";
import type{Track}from"../modules/Music";import type{Playlist}from"../modules/music/useMusic";
export function playlistJson(list:Playlist,tracks:Track[]){const byId=new Map(tracks.map(t=>[t.id,t]));return JSON.stringify({format:"archive-playlist",version:1,name:list.name,smart:list.smart,tracks:list.trackIds.flatMap(id=>{const t=byId.get(id);return t?[{id:t.id,name:t.name,album:t.album,artist:t.artist??""}]:[];})},null,2);}
export function downloadText(text:string,name:string,type="application/json"){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement("a");a.href=url;a.download=name.replace(/[\\/:*?"<>|]/g,"-");a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}

export function parsePlaylistFile(name: string, text: string, tracks: Track[]) {
  const filename = name.replace(/\.(json|m3u8?)$/i, "").trim();
  const normalize = (value: string) => value.normalize("NFC").replace(/\\/g, "/").toLowerCase();
  const byId = new Map(tracks.map((track) => [track.id, track]));
  const metadataKey = (value: { name: string; artist?: string; album?: string }) =>
    JSON.stringify([value.name, value.artist ?? "", value.album ?? ""].map(normalize));
  const byMetadata = new Map<string, Track[]>();
  const byFilename = new Map<string, { track: Track; path: string }[]>();
  for (const track of tracks) {
    const key = metadataKey(track);
    const same = byMetadata.get(key);
    if (same) same.push(track);
    else byMetadata.set(key, [track]);
    const path = normalize(track.externalFile?.relativePath ?? track.mediaFile?.relativePath ?? track.fileName ?? "");
    const filename = path.split("/").at(-1);
    if (filename) {
      const same = byFilename.get(filename);
      if (same) same.push({ track, path });
      else byFilename.set(filename, [{ track, path }]);
    }
  }
  const unique = <T,>(items: T[] | undefined) => items?.length === 1 ? items[0] : undefined;
  let title = filename;
  let smart: SmartPlaylist | undefined;
  let matched: (Track | undefined)[];
  if (/\.json$/i.test(name)) {
    const data = JSON.parse(text);
    if (data?.format !== "archive-playlist" || data.version !== 1 || !Array.isArray(data.tracks))
      throw Error("아카이브 플레이리스트 JSON 형식이 아닙니다.");
    if (data.tracks.length > 10000) throw Error("한 목록은 1만 곡까지 가져옵니다.");
    if (data.smart !== undefined) {
      if (!validSmart(data.smart)) throw Error("스마트 목록의 조건이 올바르지 않습니다.");
      smart = data.smart;
    }
    if (typeof data.name === "string" && data.name.trim()) title = data.name.trim();
    matched = data.tracks.map((entry: Record<string, unknown> | null) => {
      if (!entry || typeof entry.name !== "string" || typeof entry.album !== "string" || typeof entry.artist !== "string")
        throw Error("플레이리스트 곡 정보가 올바르지 않습니다.");
      return (typeof entry.id === "string" ? byId.get(entry.id) : undefined) ??
        unique(byMetadata.get(metadataKey({ name: entry.name, album: entry.album, artist: entry.artist })));
    });
  } else if (/\.m3u8?$/i.test(name)) {
    const paths = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
    if (paths.length > 10000) throw Error("한 목록은 1만 곡까지 가져옵니다.");
    matched = paths.map((line) => {
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(line)) return;
      const path = normalize(line);
      const matches = byFilename.get(path.split("/").at(-1) ?? "");
      const exact = matches?.filter((value) => value.path === path || path.endsWith("/" + value.path));
      return (exact?.length ? unique(exact) : unique(matches))?.track;
    });
  } else throw Error("JSON, M3U 또는 M3U8 파일을 선택하세요.");
  return {
    name: title.slice(0, 200) || "가져온 플레이리스트",
    ...(smart ? { smart } : {}),
    trackIds: matched.flatMap((track) => track ? [track.id] : []),
    missing: matched.filter((track) => !track).length,
  };
}
