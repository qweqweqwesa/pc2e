import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { repository } from "../../core/repository";
import { isDesktop } from "../../lib/desktop";
import {
  runMusicMaintenance,
  type MaintenanceMode,
  type MaintenanceStatus,
} from "../../lib/music-maintenance";
export function useMusicMaintenance({
  acquire,
  refresh,
}: {
  acquire: () => () => void;
  refresh: () => Promise<void>;
}) {
  const [maintenanceStatus, setStatus] = useState<MaintenanceStatus | null>(
    null,
  );
  const [maintenanceError, setError] = useState("");
  const [maintenanceBusy, setBusy] = useState(false);
  const active = useRef<{ controller: AbortController; epoch: string } | null>(
    null,
  );
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const job = active.current;
      job?.controller.abort();
      if (job && isDesktop && repository.session().epoch === job.epoch)
        void invoke("music_maintenance_status", {
          session: job.epoch,
          cancel: true,
        }).catch(() => {});
    };
  }, []);
  async function startMaintenance(mode: MaintenanceMode, ids?: string[]) {
    if (active.current) return;
    if (!isDesktop) {
      setError(
        "파일 다시 읽기와 ReplayGain 계산은 설치형 PC 앱에서 사용할 수 있습니다.",
      );
      return;
    }
    const count = ids ? [...new Set(ids)].length : null;
    if (count === 0) return;
    const text =
      mode === "refresh"
        ? `${count === null ? "전체" : count + "곡의"} 음악 정보를 파일 태그·표지 기준으로 다시 불러올까요? 앱에서 편집한 곡 정보는 파일 값으로 바뀝니다. 즐겨찾기·플레이리스트·원본 파일은 유지합니다.`
        : `${count === null ? "전체 음악" : count + "곡"}의 음원 전체를 분석해 트랙 ReplayGain을 계산할까요? 기존 트랙 보정값을 갱신하며 원본 파일에는 쓰지 않습니다. 많은 곡은 오래 걸릴 수 있습니다.`;
    if (!confirm(text)) return;
    let release: (() => void) | undefined;
    const job = {
      controller: new AbortController(),
      epoch: repository.session().epoch,
    };
    try {
      release = acquire();
      active.current = job;
      setBusy(true);
      setError("");
      setStatus(null);
      await runMusicMaintenance(
        {
          epoch: () => repository.session().epoch,
          start: (mode, ids, session) =>
            invoke<MaintenanceStatus>("music_maintenance_start", {
              session,
              mode,
              ids,
            }),
          status: (session, cancel) =>
            invoke<MaintenanceStatus | null>("music_maintenance_status", {
              session,
              cancel,
            }),
          delay: () => new Promise((resolve) => setTimeout(resolve, 500)),
          publish: (status) => {
            if (mounted.current) setStatus(status);
          },
          refresh: async (epoch) => {
            if (repository.session().epoch === epoch) await refresh();
          },
        },
        mode,
        ids ?? null,
        job.controller.signal,
      );
    } catch (e) {
      if (mounted.current && repository.session().epoch === job.epoch)
        setError(String(e));
      if (active.current === job && repository.session().epoch === job.epoch)
        void invoke("music_maintenance_status", {
          session: job.epoch,
          cancel: true,
        }).catch(() => {});
    } finally {
      if (active.current === job) active.current = null;
      release?.();
      if (mounted.current) setBusy(false);
    }
  }
  async function cancelMaintenance() {
    const job = active.current;
    if (!job || repository.session().epoch !== job.epoch) return;
    try {
      await invoke("music_maintenance_status", {
        session: job.epoch,
        cancel: true,
      });
    } catch (e) {
      if (mounted.current) setError(String(e));
    }
  }
  return {
    maintenanceStatus,
    maintenanceError,
    maintenanceBusy,
    startMaintenance,
    cancelMaintenance,
  };
}
