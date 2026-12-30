import { useEffect, useRef, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../../lib/desktop";
import { smartTracks } from "../../lib/smart-playlist";
import type { MusicState } from "../Music";
import type { IpodPlayback, IpodCatalogue } from "./IpodScreen";
export function ipodSnapshot(m: MusicState, artwork?: string): IpodPlayback {
  return {
    ready: m.ready,
    playing: m.playing,
    trackId: m.current?.id,
    title: m.current?.name,
    artist: m.current?.artist,
    album: m.current?.album,
    artwork,
    progress: m.progress,
    duration: m.duration,
    volume: m.muted ? 0 : m.volume,
    shuffle: m.shuffle,
    repeat: m.repeat,
    index: m.index,
    count: m.queue.length,
  };
}
export function ipodCatalogue(m: MusicState): IpodCatalogue {
  return {
    tracks: m.tracks.map((t) => ({
      id: t.id,
      name: t.name.slice(0, 300),
      album: t.album.slice(0, 300),
      artist: t.artist?.slice(0, 300),
    })),
    playlists: m.playlists.map((p) => ({
      id: p.id,
      name: p.data.name,
      trackIds: p.data.smart
        ? smartTracks(m.tracks, p.data.smart, m.playStats).map((t) => t.id)
        : p.data.trackIds,
    })),
  };
}
export function ipodControl(m: MusicState, action: string, value?: unknown) {
  if (action === "toggle") m.toggle();
  else if (action === "next") m.step(1);
  else if (action === "previous") m.step(-1);
  else if (action === "seek") m.seek(Number(value));
  else if (action === "volume") m.setVolume(Number(value));
  else if (action === "shuffle") m.toggleShuffle();
  else if (action === "repeat") m.cycleRepeat();
  else if (action === "select-list") {
    const v = value as { ids?: string[]; first?: number };
    if (!Array.isArray(v?.ids)) return;
    const byId = new Map(m.tracks.map((t) => [t.id, t]));
    const target = v.ids[v.first ?? 0];
    const tracks = v.ids
      .map((id) => byId.get(id))
      .filter((t): t is NonNullable<typeof t> => !!t);
    const index = tracks.findIndex((t) => t.id === target);
    if (index >= 0) m.playTracks(tracks, index);
  } else if (action === "select") {
    const t = m.tracks.find((t) => t.id === value);
    if (t) m.setCurrent(t);
  }
}
export function IpodBridge({
  music,
  notice,
  active = false,
  onConnection = () => {},
}: {
  music: MusicState;
  notice: (s: string) => void;
  active?: boolean;
  onConnection?: (connected: boolean) => void;
}) {
  const latest = useRef(music),
    connection = useRef(onConnection),
    enabled = useRef(active),
    sendRef = useRef<(include?: boolean) => void>(() => {});
  latest.current = music;
  const noticeRef = useRef(notice);
  noticeRef.current = notice;
  connection.current = onConnection;
  enabled.current = active;
  const catalogue = useMemo(
      () => (active ? ipodCatalogue(music) : undefined),
      [active, music.tracks, music.playlists, music.playStats],
    ),
    cat = useRef(catalogue);
  cat.current = catalogue;
  const [thumb, setThumb] = useState<string>();
  useEffect(() => {
    if (!active) {
      setThumb(undefined);
      return;
    }
    let live = true;
    setThumb(undefined);
    if (music.current?.artwork) {
      const img = new Image();
      img.onload = () => {
        if (!live) return;
        const c = document.createElement("canvas");
        c.width = 160;
        c.height = 160;
        c.getContext("2d")?.drawImage(img, 0, 0, 160, 160);
        setThumb(c.toDataURL("image/jpeg", 0.75));
      };
      img.src = music.current.artwork;
    }
    return () => {
      live = false;
    };
  }, [active, music.current?.id, music.current?.artwork]);
  const art = useRef(thumb);
  art.current = thumb;
  useEffect(() => {
    if (!isDesktop) return;
    let live = true,
      last = "",
      stops: (() => void)[] = [];
    const send = (include = false) => {
      if (!live || !enabled.current) return;
      const snapshot = ipodSnapshot(latest.current, art.current),
        key = JSON.stringify(snapshot);
      if (!include && key === last) return;
      last = key;
      void invoke("ipod_publish", {
        snapshot,
        catalogue: include ? cat.current : undefined,
      }).catch((e) => noticeRef.current(String(e)));
    };
    sendRef.current = send;
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const action = await listen<{ action: string; value?: unknown }>(
        "ipod:action",
        (e) => {
          if (!live) return;
          if (e.payload.action === "refresh") {
            enabled.current = true;
            connection.current(true);
            send(true);
          } else if (latest.current.ready)
            ipodControl(latest.current, e.payload.action, e.payload.value);
        },
      );
      const closed = await listen("ipod:closed", () => {
        enabled.current = false;
        connection.current(false);
        last = "";
      });
      if (!live) {
        action();
        closed();
        return;
      }
      stops = [action, closed];
    });
    return () => {
      live = false;
      sendRef.current = () => {};
      stops.forEach((stop) => stop());
    };
  }, []);
  useEffect(() => {
    if (active) sendRef.current(true);
  }, [active, catalogue]);
  useEffect(() => {
    if (active) sendRef.current();
  }, [
    active,
    thumb,
    music.progress,
    music.duration,
    music.playing,
    music.current,
    music.volume,
    music.muted,
    music.shuffle,
    music.repeat,
    music.index,
    music.queue,
  ]);
  return null;
}
export async function openIpod() {
  const { WebviewWindow } = await import("@tauri-apps/api/webviewWindow");
  const old = await WebviewWindow.getByLabel("ipod-player");
  if (old) {
    await old.show();
    await old.setFocus();
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const w = new WebviewWindow("ipod-player", {
      url: "index.html?player=ipod",
      title: "iPod 미니플레이어",
      width: 480,
      height: 360,
      minWidth: 320,
      minHeight: 240,
      decorations: false,
      alwaysOnTop: true,
      backgroundColor: "#ffffff",
      resizable: true,
    });
    void w.once("tauri://created", () => resolve());
    void w.once("tauri://error", (e) => reject(Error(String(e.payload))));
  });
}
