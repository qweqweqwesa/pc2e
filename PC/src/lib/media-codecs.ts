export interface CodecReport {
  known: boolean;
  version?: string;
  ffmpeg?: string;
  fallbackConfigured?: boolean;
  compatibilityOutput?: boolean;
  decoders: { codec?: string; decoder?: string; description?: string }[];
}
export const codecFamilies = {
  H264: ["h264"],
  HEVC: ["hevc"],
  AV1: ["av1"],
  VP9: ["vp9"],
  VP8: ["vp8"],
  MPEG2: ["mpeg2video"],
  MPEG4: ["mpeg4"],
  WMV: ["wmv3", "vc1"],
  FLV: ["flv1"],
  RealVideo: ["rv30", "rv40"],
  ProRes: ["prores"],
  DNxHD: ["dnxhd"],
  Theora: ["theora"],
  MJPEG: ["mjpeg"],
  FFV1: ["ffv1"],
  AAC: ["aac"],
  MP3: ["mp3"],
  AC3: ["ac3"],
  EAC3: ["eac3"],
  DTS: ["dts"],
  TrueHD: ["truehd"],
  FLAC: ["flac"],
  ALAC: ["alac"],
  Opus: ["opus"],
  Vorbis: ["vorbis"],
  PCM: ["pcm_s16le"],
} as const;
export function codecSupport(report: CodecReport) {
  const found = new Set(report.decoders.map((d) => d.codec?.toLowerCase()));
  return Object.entries(codecFamilies).map(([name, ids]) => ({
    name,
    supported: report.known ? ids.every((id) => found.has(id)) : null,
  }));
}
