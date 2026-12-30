import test from "node:test";
import assert from "node:assert/strict";
import {
  audioSettings,
  defaultAudioSettings,
  readReplayGain,
  replayGainInfo,
  processingGain,
} from "../src/lib/music-audio.ts";
import { validateTrackPatch, mergeTrackPatch } from "../src/lib/music-edit.ts";
test("audio defaults bypass processing and sanitize nonfinite/out-of-range controls", () => {
  const s = audioSettings({
    eqEnabled: true,
    bands: [Infinity, -99, 99],
    eqPreampDb: NaN,
    replayGain: "bad",
  });
  assert.deepEqual(s.bands.slice(0, 4), [0, -12, 12, 0]);
  assert.equal(s.eqPreampDb, 0);
  assert.equal(s.replayGain, "off");
  assert.equal(
    processingGain(defaultAudioSettings(), { trackGainDb: -9 }, 12).linear,
    1,
  );
});
test("ReplayGain uses dB for gain and amplitude peak ratio with album fallback", () => {
  const tags = readReplayGain({
    replaygain_track_gain: { dB: -6 },
    replaygain_album_gain: { dB: -3 },
    replaygain_track_peak: { ratio: 0.9 },
    replaygain_album_peak: { ratio: 1.1 },
  });
  const s = {
    ...defaultAudioSettings(),
    replayGain: "album",
    preventClipping: false,
  };
  assert.equal(processingGain(s, tags, 0).db, -3);
  assert.equal(processingGain({ ...s, replayGain: "track" }, tags, 0).db, -6);
  assert.equal(
    replayGainInfo(s, { trackGainDb: -2 }).source,
    "트랙 태그로 대체",
  );
  assert.equal(processingGain({ ...s, rgPreampDb: 12 }, {}, 0).db, 0);
  assert.equal(
    readReplayGain({ replaygain_track_gain: { dB: Infinity } }).trackGainDb,
    undefined,
  );
});
test("peak correction includes EQ response and preamp, while bypass preserves requested gain", () => {
  const s = {
    ...defaultAudioSettings(),
    eqEnabled: true,
    eqPreampDb: 3,
    replayGain: "track",
    rgPreampDb: 1,
  };
  const result = processingGain(s, { trackGainDb: 6, trackPeak: 2 }, 8);
  assert.ok(Math.abs(result.db - (-6.020599913 - 8)) < 1e-6);
  assert.equal(result.limited, true);
  assert.equal(
    processingGain(
      { ...s, preventClipping: false },
      { trackGainDb: 6, trackPeak: 2 },
      8,
    ).db,
    10,
  );
});
test("editable track fields preserve file identity and reject invalid artwork, paths and numbers", () => {
  const track = {
    id: "id",
    name: "old",
    album: "a",
    artist: "artist",
    trackNumber: 1,
    mediaFile: { rootId: "root", relativePath: "a/b/c.wav" },
    replayGain: { trackGainDb: -6 },
  };
  validateTrackPatch({ album: "new", favorite: true, trackNumber: undefined });
  const result = mergeTrackPatch(track, {
    album: "new",
    trackNumber: undefined,
  });
  assert.deepEqual(result.mediaFile, track.mediaFile);
  assert.deepEqual(result.replayGain, track.replayGain);
  assert.equal(result.artist, "artist");
  assert.equal(result.trackNumber, undefined);
  assert.equal(track.album, "a");
  for (const patch of [
    { name: "" },
    { trackNumber: 0 },
    { disc: 1.2 },
    { mediaFile: {} },
    { artwork: "javascript:1" },
    { artwork: "data:image/svg+xml;base64,AAAA" },
  ])
    assert.throws(() => validateTrackPatch(patch));
});
