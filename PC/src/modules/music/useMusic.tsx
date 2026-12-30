import { loadMusicHistory } from "../../core/music-history";
import { MusicProgress } from "../../lib/music-progress";
import { equalSnapshotValue } from "../../lib/snapshot-equality";
import { useMusicMaintenance } from "./useMusicMaintenance";
import type { PlayStats } from "../../lib/smart-playlist";
import { validateTrackPatch, type TrackPatch } from "../../lib/music-edit";
import { hasMeterConsumers, subscribeMeterDemand } from "../../lib/audio-meter";
import { MusicAudioEngine, needsAudioGraph } from "./audio-engine";
import {
  audioSettings,
  type AudioSettings,
} from "../../lib/music-audio";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Track } from "../Music";
import {
  readTracks,
  patchPreviewTracks,
  removePreviewTrack,
} from "./track-database";
import { beginExternalWrite, subscribeDataStatus } from "../../core/data-store";
import { isDesktop } from "../../lib/desktop";
import {
  trackSource,
  recordPlay,
  removeNativeTrack,
} from "../../core/music-storage";
import { repository } from "../../core/repository";
import { useMusicImport } from "./useMusicImport";
import { readPlaylists, usePlaylists } from "./usePlaylists";
export type { Playlist } from "./usePlaylists";
import {
  emptyPlayback,
  restorePlayback,
  queueNext,
  shuffleEntries,
  insertQueueEntries,
  reorderUpcoming,
  removeUpcoming,
  matchesUpcoming,
  clearUpcomingEntries,
  toggleQueueShuffle,
  type PlaybackState,
} from "../../lib/music-queue";
const STATE_ID = "player-state-v1";
export function useMusic(
  onNotice: (message: string) => void,
  externalProgress = false,
) {
  // Music is device-wide; long-lived audio callbacks use the current UI notice sink.
  const noticeRef = useRef(onNotice);
  noticeRef.current = onNotice;
  const notice = useCallback(
    (message: string) => noticeRef.current(message),
    [],
  );
  const externalProgressRef = useRef(externalProgress);
  externalProgressRef.current = externalProgress;
  const displayedSecond = useRef(-1);
  const detached = new URLSearchParams(location.search).has("note");
  const queued = useRef("");
  const modifying = useRef(false);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [retryingSave, setRetryingSave] = useState(false);
  const checkpointInFlight = useRef(false),
    checkpointAgain = useRef(false);
  const [mediaRevision, setMediaRevision] = useState(0);
  const engine = useRef<MusicAudioEngine | null>(null);
  const outputOperations = useRef(Promise.resolve());
  const engineOutputs = useRef(new WeakMap<MusicAudioEngine, { id: string; done: Promise<void> }>());
  const pendingOutput = useRef<{ id: string } | null>(null);
  const libraryRefresh = useRef(0);
  const decks = useRef<(HTMLAudioElement | null)[]>([null, null]);
  const deckEngines = useRef<(MusicAudioEngine | null)[]>([null, null]);
  const activeDeck = useRef(0),
    transitionToken = useRef(0);
  const prepared = useRef<{
    entryId: string;
    trackId: string;
    deck: number;
    release: () => void;
  } | null>(null);
  const adopted = useRef<{
    entryId: string;
    release: () => void;
    fade: number;
  } | null>(null);
  const outgoing = useRef<{ deck: number; cancel: () => void } | null>(null);
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const [transitionRevision, setTransitionRevision] = useState(0);
  const [sleepDeadline, setSleepDeadline] = useState<number | null>(null),
    [sleepAfterTrack, setSleepAfterTrack] = useState(false);
  const sleepRef = useRef({ deadline: sleepDeadline, after: sleepAfterTrack });
  sleepRef.current = { deadline: sleepDeadline, after: sleepAfterTrack };
  const latestTrack = useRef<Track | undefined>(undefined);
  const automaticAdvance = useRef<{ entryID: string; failed: Set<string> } | null>(null);
  const playRequest = useRef(0);
  const recordedEntry = useRef<string | null>(null);
  const [playStats, setPlayStats] = useState<PlayStats>({});
  const [tracks, setTracks] = useState<Track[]>([]);
  const { playlists, loadPlaylists, prunePlaylistTracks, savePlaylist, deletePlaylist } = usePlaylists(notice);
  const [state, setState] = useState(emptyPlayback),
    [ready, setReady] = useState(false);
  const progressClockRef = useRef<MusicProgress | null>(null);
  if (!progressClockRef.current) progressClockRef.current = new MusicProgress();
  const progressClock = progressClockRef.current;
  const [, setRemoteProgress] = useState(0);
  function setProgress(value: number) {
    progressClock.publish(value);
    if (externalProgressRef.current) setRemoteProgress(value);
  }
  const [playing, setPlaying] = useState(false),
    [duration, setDuration] = useState(0);
  const cancelTrackSource = useRef<(() => void) | null>(null);
  const audio = useRef<HTMLAudioElement>(null),
    latest = useRef(state),
    position = useRef(0),
    revision = useRef(0),
    autoplay = useRef(false),
    resume = useRef(0),
    readyRef = useRef(false),
    persistChain = useRef(Promise.resolve()),
    saveBlocked = useRef(false);
  const { importRunning, ...musicImport } = useMusicImport(readyRef, modifying, setTracks, notice);
  latest.current = state;
  const tracksById = useMemo(() => new Map(tracks.map(track => [track.id, track])), [tracks]);
  const currentEntry = state.entries[state.index];
  const current = currentEntry ? tracksById.get(currentEntry.trackId) : undefined;
  latestTrack.current = current;
  function routeOutput(processor: MusicAudioEngine, id: string) {
    const previous = engineOutputs.current.get(processor);
    if (previous?.id === id) return previous.done;
    const done = outputOperations.current.then(() => processor.setOutput(id));
    const routing = { id, done };
    engineOutputs.current.set(processor, routing);
    outputOperations.current = done.catch(() => {
      if (engineOutputs.current.get(processor) === routing) engineOutputs.current.delete(processor);
    });
    return done;
  }
  function prepareAudio() {
    if (!audio.current) return;
    try {
      if (
        !engine.current &&
        !needsAudioGraph(latest.current.audio) &&
        latest.current.audio.transition !== "crossfade" &&
        !hasMeterConsumers()
      )
        return;
      if (!engine.current) {
        engine.current = new MusicAudioEngine(audio.current);
        deckEngines.current[activeDeck.current] = engine.current;
      }
      const processor = engine.current;
      processor.update(
        latest.current.audio,
        latestTrack.current?.replayGain,
        latestTrack.current?.id,
      );
      void routeOutput(processor, pendingOutput.current?.id ?? latest.current.audio.outputDevice ?? "")
        .then(() => {
          if (engine.current === processor && audio.current && !audio.current.paused)
            return processor.resume();
        })
        .catch(() =>
          notice(
            "음질 처리를 시작하지 못했습니다. 재생 버튼을 다시 눌러 주세요.",
          ),
        );
    } catch (e) {
      notice("음질 처리를 준비하지 못했습니다. " + String(e));
    }
  }
  useEffect(() => {
    if (engine.current)
      engine.current.update(state.audio, current?.replayGain, current?.id);
    if (audio.current && !audio.current.paused) prepareAudio();
  }, [state.audio, current?.id, current?.replayGain]);
  useEffect(() => {
    if (!playing) engine.current?.suspend();
  }, [playing]);
  useEffect(
    () =>
      subscribeMeterDemand(() => {
        if (audio.current && !audio.current.paused) prepareAudio();
      }),
    [],
  );
  useEffect(
    () => () => {
      cancelTransitions();
      deckEngines.current.forEach((e) => e?.close());
      engine.current = null;
    },
    [],
  );
  useEffect(() => {
    if (detached) return;
    let cancelled = false;
    // Wait for native Core initialization rather than sending the default preview epoch.
    async function load() {
      setLoadError("");
      try {
        const [items, lists, history] = await Promise.all([
          readTracks(),
          readPlaylists(),
          loadMusicHistory(),
        ]);
        if (cancelled) return;
        const record = history.record;
        const liveIds = new Set(items.map((track) => track.id));
        const restored = restorePlayback(record?.data.playback, liveIds);
        revision.current = record?.revision ?? 0;
        queued.current = JSON.stringify(restored);
        resume.current = restored.position;
        position.current = restored.position;
        setProgress(restored.position);
        setTracks(items);
        setPlayStats(history.statistics);
        loadPlaylists(lists, liveIds);
        setState(restored);
        setReady(true);
        readyRef.current = true;
      } catch (e) {
        if (!cancelled) {
          setLoadError("음악 보관함을 읽지 못했습니다. " + String(e));
          notice("음악 보관함을 읽지 못했습니다. " + String(e));
        }
      }
    }
    let started = false;
    const tryLoad = () => {
      if (
        !started &&
        (!isDesktop || repository.session().epoch !== "preview")
      ) {
        started = true;
        void load();
      }
    };
    const off = subscribeDataStatus(tryLoad);
    tryLoad();
    return () => {
      cancelled = true;
      off();
    };
  }, [loadAttempt]);
  function persist() {
    if (!readyRef.current || saveBlocked.current) return;
    if (checkpointInFlight.current) {
      checkpointAgain.current = true;
      return;
    }
    const playback = { ...latest.current, position: position.current };
    const serialized = JSON.stringify(playback);
    if (queued.current === serialized) return;
    queued.current = serialized;
    checkpointInFlight.current = true;
    const finish = beginExternalWrite();
    persistChain.current = persistChain.current.then(async () => {
      if (saveBlocked.current) {
        checkpointInFlight.current = false;
        finish();
        return;
      }
      try {
        const saved = await repository.put(
          "play_history",
          { id: STATE_ID, recordType: "playback_state", playback },
          revision.current,
        );
        revision.current = saved.revision;
        setSaveError("");
      } catch (e) {
        saveBlocked.current = true;
        setSaveError(String(e));
        notice(
          "재생 상태를 저장하지 못했습니다. 저장 다시 시도를 사용할 수 있습니다. 다른 창과 충돌했다면 먼저 해당 창을 확인하세요. " +
            String(e),
        );
      } finally {
        checkpointInFlight.current = false;
        finish();
        if (checkpointAgain.current) {
          checkpointAgain.current = false;
          persist();
        }
      }
    });
  }
  async function retryPlaybackSave() {
    if (retryingSave) return;
    setRetryingSave(true);
    try {
      await persistChain.current;
      saveBlocked.current = false;
      queued.current = "";
      persist();
      await persistChain.current;
    } finally {
      setRetryingSave(false);
    }
  }
  useEffect(() => {
    if (ready) persist();
  }, [state, ready]);
  useEffect(() => {
    const flush = () => {
      persist();
      if (!document.hidden) {
        displayedSecond.current = Math.floor(position.current);
        setProgress(position.current);
      }
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
    };
  }, []);
  useEffect(() => {
    if (!playing || detached) return;
    let timer: ReturnType<typeof setInterval>;
    const schedule = () => {
      clearInterval(timer);
      timer = setInterval(persist, document.hidden ? 60000 : 15000);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [playing, detached]);
  useEffect(() => {
    const el = audio.current;
    if (!el || !current) return;
    let cancelled = false,
      release = () => {};
    const ownerDeck = activeDeck.current,
      adoption = adopted.current;
    setDuration(current.duration || 0);
    if (adoption?.entryId === currentEntry?.id) {
      adopted.current = null;
      release = adoption.release;
      setDuration(
        Number.isFinite(el.duration) ? el.duration : current.duration || 0,
      );
      el.volume = latest.current.volume;
      el.muted = latest.current.muted;
      if (autoplay.current) {
        prepareAudio();
        const token = transitionToken.current,
          request = ++playRequest.current,
          old = outgoing.current;
        if (adoption.fade > 0) engine.current?.fade(0, 0);
        const processor = engine.current;
        void (async () => {
          if (processor) {
            await routeOutput(processor, pendingOutput.current?.id ?? latest.current.audio.outputDevice ?? "").catch(() => {});
            await processor.resume();
          }
          if (
            cancelled ||
            token !== transitionToken.current ||
            request !== playRequest.current ||
            !autoplay.current
          )
            return false;
          await el.play();
          return true;
        })()
          .then((started) => {
            if (!started || cancelled || token !== transitionToken.current || request !== playRequest.current)
              return;
            if (adoption.fade > 0 && old) {
              engine.current?.fade(0, 1, adoption.fade);
              deckEngines.current[old.deck]?.fade(1, 0, adoption.fade);
              fadeTimer.current = setTimeout(() => {
                if (token !== transitionToken.current) return;
                old.cancel();
                deckEngines.current[old.deck]?.fade(1, 1);
                deckEngines.current[old.deck]?.suspend();
                outgoing.current = null;
                setTransitionRevision((v) => v + 1);
              }, adoption.fade * 1000);
            } else {
              old?.cancel();
              outgoing.current = null;
              setTransitionRevision((v) => v + 1);
            }
          })
          .catch((error: unknown) => {
            if (cancelled || token !== transitionToken.current) return;
            handlePlayRejection(error, el, currentEntry?.id, request);
          });
      }
    } else {
      if (adoption) {
        adoption.release();
        adopted.current = null;
      }
      void trackSource(current)
        .then((source) => {
          if (cancelled) {
            source.release();
            return;
          }
          release = source.release;
          el.src = source.url;
          el.load();
        })
        .catch((e) => {
          if (!cancelled) handleSourceFailure(currentEntry?.id, String(e));
        });
    }
    const cancel = () => {
      if (cancelled) return;
      cancelled = true;
      if (audio.current === el && latest.current.entries[latest.current.index]?.id === currentEntry?.id)
        playRequest.current++;
      el.pause();
      el.removeAttribute("src");
      el.load();
      release();
    };
    cancelTrackSource.current = cancel;
    return () => {
      if (outgoing.current?.deck !== ownerDeck) cancel();
      if (cancelTrackSource.current === cancel)
        cancelTrackSource.current = null;
    };
  }, [currentEntry?.id, current?.id, mediaRevision]);
  useEffect(() => {
    cancelPreload();
    const s = latest.current,
      next = s.index + 1;
    if (
      !playing ||
      !ready ||
      !current ||
      outgoing.current ||
      s.audio.transition === "off" ||
      s.repeat === "one" ||
      sleepAfterTrack ||
      !s.entries.length
    )
      return;
    if (next >= s.entries.length && s.repeat !== "all") return;
    const entry = s.entries[next % s.entries.length],
      track = tracksById.get(entry.trackId),
      el = audio.current;
    if (!track || !el || duration <= 0) return;
    const remaining = Math.max(0, duration - position.current);
    if (
      sleepDeadline !== null &&
      sleepDeadline <= Date.now() + remaining * 1000
    )
      return;
    let cancelled = false;
    const timer = setTimeout(
      () => {
        const deck = 1 - activeDeck.current,
          target = decks.current[deck];
        if (!target) return;
        void trackSource(track)
          .then((source) => {
            if (cancelled) {
              source.release();
              return;
            }
            prepared.current = {
              entryId: entry.id,
              trackId: track.id,
              deck,
              release: source.release,
            };
            target.preload = "auto";
            target.src = source.url;
            target.load();
          })
          .catch(() => {});
      },
      Math.max(0, remaining - 15) * 1000,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
      cancelPreload();
    };
  }, [
    playing,
    ready,
    currentEntry?.id,
    duration,
    state.entries,
    tracksById,
    state.repeat,
    state.audio.transition,
    state.audio.crossfadeSeconds,
    transitionRevision,
    sleepDeadline,
    sleepAfterTrack,
  ]);
  useEffect(() => {
    if (sleepDeadline === null) return;
    const timer = setTimeout(
      () => {
        if (sleepRef.current.deadline !== sleepDeadline) return;
        pausePlayback();
        setSleepDeadline(null);
        setSleepAfterTrack(false);
      },
      Math.max(0, sleepDeadline - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [sleepDeadline]);
  useEffect(() => {
    decks.current.forEach((el) => {
      if (el) {
        el.volume = state.volume;
        el.muted = state.muted;
      }
    });
  }, [state.volume, state.muted]);
  const sourceFailed = useRef(false);
  function requestPlay(el: HTMLAudioElement, entryID: string | undefined) {
    const request = ++playRequest.current;
    void el.play().catch((error: unknown) => handlePlayRejection(error, el, entryID, request));
  }
  function handlePlayRejection(error: unknown, el: HTMLAudioElement, entryID: string | undefined, request: number) {
    if (request !== playRequest.current || el !== audio.current || !entryID ||
        latest.current.entries[latest.current.index]?.id !== entryID) return;
    if (error instanceof Error && error.name === "NotSupportedError") {
      handleSourceFailure(entryID, "이 오디오 파일을 재생할 수 없습니다. 다른 곡을 선택해 주세요.");
      return;
    }
    cancelTransitions();
    automaticAdvance.current = null;
    autoplay.current = false;
    setPlaying(false);
    notice("재생 버튼을 눌러 음악을 다시 시작하세요.");
  }
  function play(keepAutomatic = false) {
    if (!keepAutomatic) automaticAdvance.current = null;
    prepareAudio();
    if (sourceFailed.current) {
      playRequest.current++;
      sourceFailed.current = false;
      autoplay.current = true;
      resume.current = position.current;
      setMediaRevision((n) => n + 1);
      return;
    }
    autoplay.current = true;
    if (audio.current?.getAttribute("src"))
      requestPlay(audio.current, latest.current.entries[latest.current.index]?.id);
  }
  function pausePlayback() {
    playRequest.current++;
    cancelTransitions();
    automaticAdvance.current = null;
    autoplay.current = false;
    resume.current = position.current;
    audio.current?.pause();
    setPlaying(false);
    persist();
  }
  function resetPosition(value = 0) {
    resume.current = value;
    position.current = value;
    setProgress(value);
  }
  function playIndex(index: number, shouldPlay = true, failed?: Set<string>) {
    cancelTransitions();
    setTransitionRevision((v) => v + 1);
    prepareAudio();
    const entry = latest.current.entries[index];
    if (!entry) return;
    playRequest.current++;
    automaticAdvance.current = failed ? { entryID: entry.id, failed } : null;
    autoplay.current = shouldPlay;
    if (shouldPlay) recordedEntry.current = null;
    resetPosition();
    if (latest.current.entries[index].id === currentEntry?.id) {
      if (audio.current) audio.current.currentTime = 0;
      if (shouldPlay) play(failed !== undefined);
      else audio.current?.pause();
    } else setState((s) => ({ ...s, index, position: 0 }));
  }
  function playTracks(items: Track[], first = 0, shuffleMode?: boolean, offset=0) {
    if (!items.length) return;
    const shuffled = shuffleMode ?? state.shuffle;
    playRequest.current++;
    automaticAdvance.current = null;
    cancelTransitions();
    prepareAudio();
    let entries = items.map((t) => ({
      id: crypto.randomUUID(),
      trackId: t.id,
    }));
    const shuffleOrder = entries.map((e) => e.id);
    let index = Number.isInteger(first) ? Math.max(0, Math.min(items.length - 1, first)) : 0;
    if (shuffled) {
      entries = [
        entries[index],
        ...shuffleEntries(entries.filter((_, i) => i !== index)),
      ];
      index = 0;
    }
    if (shuffleMode !== undefined) automaticAdvance.current = { entryID: entries[index].id, failed: new Set() };
    autoplay.current = true;
    resetPosition(offset);
    setState((s) => ({ ...s, entries, shuffleOrder, index, position: offset, shuffle: shuffled }));
  }
  function selectTrack(track: Track) {
    const i = state.entries.findIndex((e) => e.trackId === track.id);
    if (i >= 0) playIndex(i);
    else
      playTracks(
        tracks,
        tracks.findIndex((t) => t.id === track.id),
      );
  }
  function toggle() {
    if (!current) {
      if (tracks.length) playTracks(tracks);
      else notice("음악에서 오디오 파일을 먼저 추가하세요.");
    } else if (audio.current?.paused) play();
    else pausePlayback();
  }
  function step(delta: number, ended = false) {
    if (delta < 0 && !ended && position.current > 3) {
      seek(0);
      return;
    }
    const next = queueNext(latest.current, delta, ended);
    if (next.stop) {
      if (!ended) {
        if (delta < 0) seek(0);
        return;
      }
      pausePlayback();
      return;
    }
    playIndex(next.index, ended || !!(audio.current && !audio.current.paused), ended ? new Set() : undefined);
  }
  function handleSourceFailure(entryID: string | undefined, message: string) {
    const advance = automaticAdvance.current;
    const s = latest.current;
    if (!entryID || s.entries[s.index]?.id !== entryID) return;
    if (advance && advance.entryID !== entryID) return;
    playRequest.current++;
    cancelTransitions();
    engine.current?.suspend();
    if (advance && entryID === advance.entryID &&
        autoplay.current && !sleepRef.current.after &&
        (sleepRef.current.deadline === null || Date.now() < sleepRef.current.deadline)) {
      advance.failed.add(advance.entryID);
      for (let offset = 1; offset < s.entries.length; offset++) {
        const candidate = s.index + offset;
        if (candidate >= s.entries.length && s.repeat !== "all") break;
        const index = candidate % s.entries.length;
        if (advance.failed.has(s.entries[index].id)) continue;
        playIndex(index, true, advance.failed);
        return;
      }
    }
    automaticAdvance.current = null;
    autoplay.current = false;
    sourceFailed.current = true;
    setPlaying(false);
    notice(message);
  }
  function seek(value: number) {
    const el = audio.current;
    if (!el || !currentEntry || !current || sourceFailed.current || !Number.isFinite(value) ||
        latest.current.entries[latest.current.index]?.id !== currentEntry.id) return;
    const hasMetadata = el.readyState >= 1 && !!el.getAttribute("src");
    const length = hasMetadata ? el.duration : current.duration ?? 0;
    if (!Number.isFinite(length) || length <= 0) return;
    cancelTransitions();
    const next = Math.max(0, Math.min(value, length));
    if (hasMetadata) el.currentTime = next;
    else resume.current = next;
    setTransitionRevision((v) => v + 1);
    position.current = next;
    setProgress(next);
    persist();
  }
  function enqueue(track: Track, next: boolean) {
    enqueueTracks([track], next);
  }
  function enqueueTracks(tracks: Track[], next: boolean, beforeID?: string) {
    if (!tracks.length) return;
    const snapshot = latest.current;
    if (beforeID && snapshot.entries.findIndex((entry) => entry.id === beforeID) <= snapshot.index) return;
    cancelTransitions();
    setTransitionRevision((v) => v + 1);
    if (!latest.current.entries.length) autoplay.current = false;
    const added = tracks.map((track) => ({ id: crypto.randomUUID(), trackId: track.id }));
    setState((s) => insertQueueEntries(s, added, next, beforeID));
  }
  function activateQueueEntry(id: string) {
    const { entries, index } = latest.current;
    const selected = entries.findIndex((entry) => entry.id === id);
    if (selected < 0) return;
    if (selected === index) toggle();
    else playIndex(selected);
  }
  function reorderQueue(fromID: string, toID: string) {
    if (fromID === toID) return;
    cancelTransitions();
    setState((s) => reorderUpcoming(s, fromID, toID));
  }
  function removeQueued(id: string) {
    cancelTransitions();
    setState((s) => removeUpcoming(s, id));
  }
  function clearUpcoming(expected: readonly string[], currentID: string) {
    if (!matchesUpcoming(latest.current, expected, currentID)) return;
    cancelTransitions();
    setState((s) => clearUpcomingEntries(s, expected, currentID));
  }
  function toggleShuffle() {
    cancelTransitions();
    setState((s) => toggleQueueShuffle(s));
  }
  async function updateTracks(
    changes: { track: Track; patch: TrackPatch }[],
  ): Promise<boolean> {
    if (modifying.current || importRunning.current) {
      notice("다른 음악 저장 작업이 끝난 뒤 다시 시도하세요.");
      return false;
    }
    modifying.current = true;
    setLibraryBusy(true);
    const finish = beginExternalWrite();
    let saved = 0;
    try {
      for (const change of changes) validateTrackPatch(change.patch);
      if (isDesktop) {
        for (const { track, patch } of changes) {
          const expected = Object.fromEntries(
            Object.keys(patch).map((k) => [
              k,
              (track as unknown as Record<string, unknown>)[k] ?? null,
            ]),
          );
          const changes: Record<string, unknown> = { ...patch };
          if ("artwork" in patch && track.artworkFile) {
            expected.artwork = track.cachedArtwork
              ? null
              : (track.artwork ?? null);
            expected.artworkFile = track.artworkFile;
            changes.artworkFile = null;
          }
          await repository.patch<Track>("track", track.id, changes, expected);
          saved++;
        }
      } else {
        await patchPreviewTracks(changes);
        saved = changes.length;
      }
      setTracks(await readTracks());
      return true;
    } catch (e) {
      notice(`${changes.length}곡 중 ${saved}곡 저장됨. ${String(e)}`);
      setTracks(await readTracks().catch(() => tracks));
      return false;
    } finally {
      finish();
      modifying.current = false;
      setLibraryBusy(false);
    }
  }
  async function removeTrack(
    track: Track,
    deleteFile: boolean,
  ): Promise<boolean> {
    if (modifying.current || importRunning.current) {
      setRemoveError("다른 음악 저장 작업이 끝난 뒤 다시 시도하세요.");
      return false;
    }
    setRemoveError("");
    modifying.current = true;
    setLibraryBusy(true);
    const finish = beginExternalWrite();
    try {
      if (current?.id === track.id) {
        automaticAdvance.current = null;
        autoplay.current = false;
        resume.current = position.current;
        cancelTrackSource.current?.();
        setPlaying(false);
      }
      if (isDesktop) await removeNativeTrack(track, deleteFile);
      else await removePreviewTrack(track, deleteFile);
      const items = await readTracks().catch(() =>
        tracks.filter((item) => item.id !== track.id),
      );
      if (latest.current.entries[latest.current.index]?.trackId === track.id) {
        resetPosition();
        setDuration(0);
      }
      const ids = new Set(items.map((t) => t.id));
      setTracks(items);
      prunePlaylistTracks(ids);
      setState((s) =>
        restorePlayback({ ...s, position: position.current }, ids),
      );
      return true;
    } catch (e) {
      const message = "음악을 제거하지 못했습니다. " + String(e);
      setRemoveError(message);
      if (latest.current.entries[latest.current.index]?.trackId === track.id)
        setMediaRevision((value) => value + 1);
      notice(message);
      return false;
    } finally {
      finish();
      modifying.current = false;
      setLibraryBusy(false);
    }
  }
  function cancelPreload() {
    const next = prepared.current;
    prepared.current = null;
    if (next) {
      const el = decks.current[next.deck];
      if (el && el !== audio.current) {
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
      next.release();
    }
  }
  function cancelTransitions() {
    transitionToken.current++;
    cancelPreload();
    clearTimeout(fadeTimer.current);
    const old = outgoing.current;
    outgoing.current = null;
    if (old) {
      old.cancel();
      deckEngines.current[old.deck]?.fade(1, 1);
      deckEngines.current[old.deck]?.suspend();
    }
    if (adopted.current) adopted.current.fade = 0;
    engine.current?.fade(1, 1);
  }
  function promotePrepared(fade: number): boolean {
    const next = prepared.current,
      s = latest.current;
    if (
      !next ||
      outgoing.current ||
      s.repeat === "one" ||
      sleepRef.current.after
    )
      return false;
    const index = (s.index + 1) % Math.max(1, s.entries.length);
    if (
      (s.index + 1 >= s.entries.length && s.repeat !== "all") ||
      s.entries[index]?.id !== next.entryId
    )
      return false;
    const target = decks.current[next.deck],
      oldDeck = activeDeck.current;
    if (!target || target.readyState < 2) return false;
    if (
      sleepRef.current.deadline !== null &&
      sleepRef.current.deadline <=
        Date.now() +
          Math.max(
            0,
            (audio.current?.duration ?? 0) - (audio.current?.currentTime ?? 0),
          ) *
            1000
    )
      return false;
    prepared.current = null;
    transitionToken.current++;
    outgoing.current = {
      deck: oldDeck,
      cancel: cancelTrackSource.current ?? (() => {}),
    };
    activeDeck.current = next.deck;
    audio.current = target;
    engine.current = deckEngines.current[next.deck];
    adopted.current = {
      entryId: next.entryId,
      release: next.release,
      fade: Math.min(
        fade,
        (Number.isFinite(target.duration) ? target.duration : fade) / 2,
      ),
    };
    automaticAdvance.current = { entryID: next.entryId, failed: new Set() };
    autoplay.current = true;
    resume.current = 0;
    position.current = 0;
    setProgress(0);
    setState((old) => ({ ...old, index, position: 0 }));
    return true;
  }
  const player = (
    <>
      {[0, 1].map((deck) => (
        <audio
          key={deck}
          crossOrigin="anonymous"
          ref={(el) => {
            decks.current[deck] = el;
            if (el && activeDeck.current === deck) audio.current = el;
          }}
          onPlay={(event) => {
            if (event.currentTarget !== audio.current) return;
            if (!autoplay.current) {
              event.currentTarget.pause();
              return;
            }
            automaticAdvance.current = null;
            setPlaying(true);
            if (recordedEntry.current === currentEntry?.id) return;
            recordedEntry.current = currentEntry?.id ?? null;
            if (current)
              void recordPlay(current.id)
                .then(() => {
                  const id = current.id,
                    now = new Date().toISOString();
                  setPlayStats((s) => ({
                    ...s,
                    [id]: {
                      count: Math.min(100000000, (s[id]?.count ?? 0) + 1),
                      lastPlayed: now,
                    },
                  }));
                })
                .catch((e) => notice(String(e)));
          }}
          onPause={(event) => {
            if (
              event.currentTarget !== audio.current ||
              !event.currentTarget.paused ||
              event.currentTarget.ended
            )
              return;
            cancelTransitions();
            setPlaying(false);
            engine.current?.suspend();
            persist();
          }}
          onTimeUpdate={(e) => {
            if (
              e.currentTarget !== audio.current ||
              e.currentTarget.readyState < 1 ||
              !e.currentTarget.getAttribute("src")
            )
              return;
            if (latest.current.audio.transition === "crossfade") {
              const remaining =
                e.currentTarget.duration - e.currentTarget.currentTime;
              const nextElement = prepared.current
                ? decks.current[prepared.current.deck]
                : null;
              const nextDuration = nextElement?.duration;
              const fade = Math.min(
                latest.current.audio.crossfadeSeconds ?? 4,
                e.currentTarget.duration / 2,
                Number.isFinite(nextDuration) ? nextDuration! / 2 : 0,
              );
              if (
                remaining > 0 &&
                remaining <= fade &&
                promotePrepared(Math.min(fade, remaining))
              )
                return;
            }
            position.current = e.currentTarget.currentTime;
            const second = Math.floor(position.current);
            if (
              (!document.hidden || externalProgressRef.current) &&
              second !== displayedSecond.current
            ) {
              displayedSecond.current = second;
              setProgress(position.current);
            }
          }}
          onLoadedMetadata={(e) => {
            if (e.currentTarget !== audio.current) return;
            sourceFailed.current = false;
            const el = e.currentTarget;
            const length = Number.isFinite(el.duration) ? el.duration : 0;
            setDuration(length);
            const next = Math.min(resume.current, Math.max(0, length - 0.01));
            if (next > 0) el.currentTime = next;
            position.current = next;
            setProgress(next);
            resume.current = 0;
            if (autoplay.current) {
              prepareAudio();
              requestPlay(el, currentEntry?.id);
            }
          }}
          onEnded={(event) => {
            if (event.currentTarget !== audio.current) return;
            if (
              sleepRef.current.after ||
              (sleepRef.current.deadline !== null &&
                Date.now() >= sleepRef.current.deadline)
            ) {
              pausePlayback();
              setSleepAfterTrack(false);
              setSleepDeadline(null);
              return;
            }
            if (!promotePrepared(0)) step(1, true);
          }}
          onError={(event) => {
            if (event.currentTarget !== audio.current) return;
            handleSourceFailure(
              currentEntry?.id,
              current?.externalFile
                ? "외장하드·음악 폴더 연결을 확인하세요. 연결 후 재생을 누르면 현재 위치에서 다시 시도합니다."
                : "재생할 수 없는 오디오 파일입니다. 다른 파일을 선택해 주세요.",
            );
          }}
        />
      ))}
    </>
  );
  const maintenance = useMusicMaintenance({
    acquire: () => {
      if (modifying.current || importRunning.current || !readyRef.current)
        throw Error("다른 음악 작업을 끝낸 뒤 다시 시도하세요.");
      modifying.current = true;
      setLibraryBusy(true);
      const finish = beginExternalWrite();
      return () => {
        finish();
        modifying.current = false;
        setLibraryBusy(false);
      };
    },
    refresh: async () => {
      const epoch = repository.session().epoch;
      const next = await readTracks();
      if (epoch !== repository.session().epoch) return;
      setTracks(next);
    },
  });
  return {
    ...maintenance,
    pause: pausePlayback,
    capturePlayback:()=>({position:audio.current?.currentTime??position.current,playing:!!audio.current&&!audio.current.paused}),
    restorePlayback(index:number,seconds:number,playing:boolean){
      if(!latest.current.entries[index])return;
      const same=index===latest.current.index;
      if(!same){
        playIndex(index,playing);
        resetPosition(seconds);
      }else{
        seek(seconds);
        if(playing)play();else pausePlayback();
      }
    },
    async selectOutput(id: string) {
      cancelTransitions();
      setTransitionRevision((v) => v + 1);
      if (!audio.current) throw Error("플레이어가 준비되지 않았습니다.");
      if (!engine.current) {
        engine.current = new MusicAudioEngine(audio.current);
        deckEngines.current[activeDeck.current] = engine.current;
      }
      const request = { id };
      pendingOutput.current = request;
      try {
        let processor: MusicAudioEngine | null = engine.current;
        while (processor && pendingOutput.current === request) {
          await routeOutput(processor, id);
          if (pendingOutput.current !== request) return;
          if (engine.current === processor) {
            setState((s) => ({ ...s, audio: { ...s.audio, outputDevice: id } }));
            return;
          }
          processor = engine.current;
        }
      } catch (error) {
        if (pendingOutput.current !== request) return;
        if (engine.current)
          void routeOutput(engine.current, latest.current.audio.outputDevice ?? "").catch(() => {});
        throw error;
      } finally {
        if (pendingOutput.current === request) pendingOutput.current = null;
      }
    },
    async reloadLibrary() {
      if (modifying.current)
        throw Error("진행 중인 음악 작업을 먼저 끝내거나 취소하세요.");
      const request = ++libraryRefresh.current;
      const playback = playRequest.current;
      const entry = latest.current.entries[latest.current.index];
      const items = await readTracks();
      if (request !== libraryRefresh.current) return;
      const selected = latest.current.entries[latest.current.index];
      const refreshedTrack = items.find((track) => track.id === selected?.trackId);
      const previousTrack = latestTrack.current;
      const ids = new Set(items.map((track) => track.id));
      if (selected && !refreshedTrack) {
        pausePlayback();
        resetPosition();
        setDuration(0);
      } else if (refreshedTrack && playback === playRequest.current &&
                 entry?.id === selected?.id) {
        const sourceChanged = previousTrack && (
          previousTrack.fileName !== refreshedTrack.fileName ||
          !equalSnapshotValue(previousTrack.mediaFile, refreshedTrack.mediaFile) ||
          !equalSnapshotValue(previousTrack.offlineFile, refreshedTrack.offlineFile) ||
          !equalSnapshotValue(previousTrack.externalFile, refreshedTrack.externalFile)
        );
        if (sourceChanged || sourceFailed.current) {
          resume.current = position.current;
          setMediaRevision((n) => n + 1);
        }
      }
      setTracks(items);
      setState((s) => s.entries.some((item) => !ids.has(item.trackId))
        ? restorePlayback({ ...s, position: position.current }, ids)
        : s);
    },
    tracks,
    saveError,
    retryingSave,
    retryPlaybackSave,
    libraryBusy,
    updateTracks,
    removeTrack,
    removeError,
    audioSettings: state.audio,
    setAudioSettings: (value: AudioSettings) => {
      cancelTransitions();
      setTransitionRevision((v) => v + 1);
      setState((s) => ({ ...s, audio: audioSettings(value) }));
    },
    sleepDeadline,
    sleepAfterTrack,
    setSleep(minutes: number) {
      cancelTransitions();
      setSleepAfterTrack(false);
      setSleepDeadline(
        Number.isInteger(minutes) && minutes > 0 && minutes <= 180
          ? Date.now() + minutes * 60000
          : null,
      );
    },
    stopAfterCurrentTrack() {
      cancelTransitions();
      setSleepDeadline(null);
      setSleepAfterTrack(true);
    },
    playlists,
    playStats,
    current,
    playing,
    get progress() {
      return progressClock.getSnapshot();
    },
    progressClock,
    duration,
    ready,
    loadError,
    retryLibrary: () => {
      setReady(false);
      readyRef.current = false;
      setLoadAttempt((v) => v + 1);
    },
    ...musicImport,
    player: detached ? null : player,
    queue: state.entries,
    index: state.index,
    shuffle: state.shuffle,
    repeat: state.repeat,
    volume: state.volume,
    muted: state.muted || state.volume === 0,
    setCurrent: selectTrack,
    playTracks,
    playIndex,
    activateQueueEntry,
    toggle,
    step,
    seek,
    seekRelative: (delta: number) => seek(position.current + delta),
    enqueue,
    enqueueTracks,
    clearUpcoming,
    reorderQueue,
    removeQueued,
    toggleShuffle,
    adjustVolume: (delta: number) => {
      setState((s) => ({
        ...s,
        volume: Math.min(1, Math.max(0, (s.muted ? 0 : s.volume) + delta)),
        muted: false,
      }));
    },
    savePlaylist,
    deletePlaylist,
    setVolume: (volume: number) => {
      if (Number.isFinite(volume))
        setState((s) => ({
          ...s,
          volume: Math.min(1, Math.max(0, volume)),
          muted: false,
        }));
    },
    toggleMute: () =>
      setState((s) => ({
        ...s,
        muted: s.volume === 0 ? false : !s.muted,
        volume: s.volume === 0 ? 0.7 : s.volume,
      })),
    cycleRepeat: () => {
      cancelTransitions();
      setState((s) => ({
        ...s,
        repeat: s.repeat === "off" ? "all" : s.repeat === "all" ? "one" : "off",
      }));
    },
  };
}
