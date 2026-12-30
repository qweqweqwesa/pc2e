export const EQ_FREQUENCIES = [
  32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
];
export interface ReplayGain {
  trackGainDb?: number;
  albumGainDb?: number;
  trackPeak?: number;
  albumPeak?: number;
}
export interface AudioSettings {
  transition?: "off"|"seamless"|"crossfade";
  crossfadeSeconds?:number;
  leveling?:boolean;
  outputDevice?:string;
  eqEnabled: boolean;
  bands: number[];
  eqPreampDb: number;
  replayGain: "off" | "track" | "album";
  rgPreampDb: number;
  preventClipping: boolean;
}
export const defaultAudioSettings = (): AudioSettings => ({
  transition:"seamless",
  crossfadeSeconds:4,
  leveling:false,
  outputDevice:"",
  eqEnabled: false,
  bands: Array(10).fill(0),
  eqPreampDb: 0,
  replayGain: "off",
  rgPreampDb: 0,
  preventClipping: true,
});
const bounded = (v: unknown, min: number, max: number, fallback = 0) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.min(max, Math.max(min, v))
    : fallback;
export function audioSettings(raw: unknown): AudioSettings {
  const s = (raw ?? {}) as Partial<AudioSettings>;
  return {
    transition:["off","crossfade"].includes(String(s.transition))?s.transition:"seamless",
    crossfadeSeconds:bounded(s.crossfadeSeconds,1,12,4),
    leveling:s.leveling===true,
    outputDevice:typeof s.outputDevice==="string"&&s.outputDevice.length<1024?s.outputDevice:"",
    eqEnabled: s.eqEnabled === true,
    bands: EQ_FREQUENCIES.map((_, i) => bounded(s.bands?.[i], -12, 12)),
    eqPreampDb: bounded(s.eqPreampDb, -12, 12),
    replayGain: ["track", "album"].includes(String(s.replayGain))
      ? (s.replayGain as "track" | "album")
      : "off",
    rgPreampDb: bounded(s.rgPreampDb, -12, 12),
    preventClipping: s.preventClipping !== false,
  };
}
export function readReplayGain(common: {
  replaygain_track_gain?: { dB: number };
  replaygain_album_gain?: { dB: number };
  replaygain_track_peak?: { ratio: number };
  replaygain_album_peak?: { ratio: number };
}): ReplayGain {
  const gain = (n: unknown) =>
    typeof n === "number" && Number.isFinite(n) && n >= -60 && n <= 60
      ? n
      : undefined;
  const peak = (n: unknown) =>
    typeof n === "number" && Number.isFinite(n) && n > 0 && n <= 100
      ? n
      : undefined;
  return {
    trackGainDb: gain(common.replaygain_track_gain?.dB),
    albumGainDb: gain(common.replaygain_album_gain?.dB),
    trackPeak: peak(common.replaygain_track_peak?.ratio),
    albumPeak: peak(common.replaygain_album_peak?.ratio),
  };
}
export function replayGainInfo(settings: AudioSettings, tags?: ReplayGain) {
  const usable = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= -60 && v <= 60;
  if (settings.replayGain === "off")
    return { db: 0, peak: undefined as number | undefined, source: "끔" };
  const album = settings.replayGain === "album" && usable(tags?.albumGainDb);
  const value = album ? tags?.albumGainDb : tags?.trackGainDb;
  if (!usable(value))
    return {
      db: 0,
      peak: undefined as number | undefined,
      source: "태그 없음 · 보정 0 dB",
    };
  const peak = album ? tags?.albumPeak : tags?.trackPeak;
  return {
    db: Number(value) + settings.rgPreampDb,
    peak:
      typeof peak === "number" && Number.isFinite(peak) && peak > 0
        ? peak
        : undefined,
    source: album
      ? "앨범"
      : settings.replayGain === "album"
        ? "트랙 태그로 대체"
        : "트랙",
  };
}
export function processingGain(
  settings: AudioSettings,
  tags: ReplayGain | undefined,
  eqPeakDb: number,
) {
  const info = replayGainInfo(settings, tags);
  const requested = info.db + (settings.eqEnabled ? settings.eqPreampDb : 0);
  const processing = settings.eqEnabled || settings.replayGain !== "off";
  const ceiling =
    -20 * Math.log10(info.peak ?? 1) -
    (settings.eqEnabled ? Math.max(0, eqPeakDb) : 0);
  const db =
    settings.preventClipping && processing
      ? Math.min(requested, ceiling)
      : requested;
  return {
    db,
    linear: 10 ** (db / 20),
    source: info.source,
    limited: db < requested - 0.001,
  };
}
export const EQ_PRESETS: Record<string, number[]> = {
  플랫: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "저음 강조": [5, 4, 3, 1, 0, 0, 0, 0, 0, 0],
  보컬: [-2, -2, -1, 0, 2, 3, 3, 1, 0, -1],
  "고음 완화": [0, 0, 0, 0, 0, 0, -1, -3, -5, -6],
};
