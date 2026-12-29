import type { Track } from "../modules/Music";
export type TrackPatch = Partial<
  Pick<
    Track,
    | "name"
    | "artist"
    | "album"
    | "albumArtist"
    | "disc"
    | "trackNumber"
    | "artwork"
    | "favorite"
    | "genre"
    | "year"
    | "lyrics"
  >
>;
export function validateTrackPatch(patch: TrackPatch) {
  const allowed = [
    "name",
    "artist",
    "album",
    "albumArtist",
    "disc",
    "trackNumber",
    "artwork",
    "favorite",
    "genre",
    "year",
    "lyrics",
  ];
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.includes(key)) throw Error("수정할 수 없는 곡 정보입니다.");
    if (
      ["name", "artist", "album", "albumArtist"].includes(key) &&
      (typeof value !== "string" ||
        value.length > 1000 ||
        (["name", "album"].includes(key) && !value.trim()))
    )
      throw Error("곡명·앨범명과 입력 길이를 확인하세요.");
    if (
      ["disc", "trackNumber"].includes(key) &&
      value !== undefined &&
      (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 9999)
    )
      throw Error("트랙·디스크 번호는 1~9999로 입력하세요.");
    if(key==="genre" && (typeof value!=="string" || value.length>200)) throw Error("장르는 200자까지 입력하세요.");
    if(key==="year" && value!==undefined && (!Number.isInteger(value) || Number(value)<1 || Number(value)>9999)) throw Error("연도는 1~9999로 입력하세요.");
    if(key==="lyrics" && (typeof value!=="string" || value.length>200000)) throw Error("가사는 200,000자까지 입력하세요.");
    if (key === "favorite" && typeof value !== "boolean")
      throw Error("즐겨찾기 값 오류");
    if (
      key === "artwork" &&
      value !== undefined &&
      (typeof value !== "string" ||
        value.length > 2800000 ||
        !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(value))
    )
      throw Error("지원하는 표지 이미지가 아닙니다.");
  }
}
export function mergeTrackPatch(track: Track, patch: TrackPatch): Track {
  const result = { ...track, ...patch };
  for (const key of Object.keys(patch) as (keyof TrackPatch)[])
    if (patch[key] === undefined) delete result[key];
  return result;
}
