import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AppFeedback } from "../../components/AppFeedback";
import {
  IpodScreen,
  type IpodPlayback,
  type IpodCatalogue,
} from "./IpodScreen";
export const emptyIpod: IpodPlayback = {
  ready: false,
  playing: false,
  progress: 0,
  duration: 0,
  volume: 0.7,
  shuffle: false,
  repeat: "off",
  index: 0,
  count: 0,
};
export function IpodRemote() {
  const [state, setState] = useState(emptyIpod),
    [catalogue, setCatalogue] = useState<IpodCatalogue>({
      tracks: [],
      playlists: [],
    }),
    [error, setError] = useState(""),
    [retrying, setRetrying] = useState(false);
  const alive = useRef(true),
    locked = useRef(false);
  const apply = useCallback(
    (value: { snapshot?: IpodPlayback; catalogue?: IpodCatalogue }) => {
      if (!alive.current) return;
      if (value?.snapshot) setState(value.snapshot);
      if (value?.catalogue) setCatalogue(value.catalogue);
    },
    [],
  );
  const refresh = useCallback(async () => {
    if (locked.current) return;
    locked.current = true;
    setRetrying(true);
    try {
      apply(await invoke("ipod_get"));
      await invoke("ipod_action", { action: "refresh" });
      if (alive.current) setError("");
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      locked.current = false;
      if (alive.current) setRetrying(false);
    }
  }, [apply]);
  useEffect(() => {
    alive.current = true;
    let active = true;
    let off: (() => void) | undefined;
    void (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      if (!active) return;
      const dispose = await listen<{
        snapshot?: IpodPlayback;
        catalogue?: IpodCatalogue;
      }>("ipod:state", (event) => { if (active) apply(event.payload); });
      if (!active) {
        dispose();
        return;
      }
      off = dispose;
      await refresh();
    })().catch((e) => {
      if (active && alive.current) setError(String(e));
    });
    return () => {
      active = false;
      alive.current = false;
      off?.();
    };
  }, [apply, refresh]);
  return (
    <div className="ipod-window-layout">
      <AppFeedback
        issues={
          error
            ? [
                {
                  id: "ipod-connection",
                  title: "음악 플레이어에 연결하지 못했습니다",
                  detail: error,
                  actions: (
                    <button
                      className="secondary"
                      disabled={retrying}
                      onClick={() => void refresh()}
                    >
                      다시 연결
                    </button>
                  ),
                },
              ]
            : []
        }
        dismiss={() => {}}
        showHistory={() => {}}
      />
      <IpodScreen
        snapshot={state}
        catalogue={catalogue}
        onAction={(action, value) =>
          void invoke("ipod_action", { action, value }).catch((e) => {
            if (alive.current) setError(String(e));
          })
        }
        onClose={() =>
          void import("@tauri-apps/api/window").then((module) =>
            module.getCurrentWindow().close(),
          )
        }
      />
    </div>
  );
}
