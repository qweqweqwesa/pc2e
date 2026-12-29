export type MaintenanceMode = "refresh" | "replaygain";
export interface MaintenanceStatus {
  id: string;
  mode: MaintenanceMode;
  running: boolean;
  done: number;
  total: number;
  saved: number;
  failed: number;
  current: string;
  cancelled: boolean;
  errors: string[];
}
export interface MaintenanceBridge {
  epoch: () => string;
  start: (
    mode: MaintenanceMode,
    ids: string[] | null,
    epoch: string,
  ) => Promise<MaintenanceStatus>;
  status: (epoch: string, cancel: boolean) => Promise<MaintenanceStatus | null>;
  delay: () => Promise<void>;
  publish: (job: MaintenanceStatus) => void;
  refresh: (epoch: string) => Promise<void>;
}
// One poll at a time. A stale session or job cannot update another library.
export async function runMusicMaintenance(
  bridge: MaintenanceBridge,
  mode: MaintenanceMode,
  ids: string[] | null,
  signal: AbortSignal,
) {
  const epoch = bridge.epoch();
  const active = () => !signal.aborted && bridge.epoch() === epoch;
  if (!active()) return;
  let job = await bridge.start(
    mode,
    ids === null ? null : [...new Set(ids)],
    epoch,
  );
  if (!active()) return;
  const id = job.id;
  bridge.publish(job);
  try {
    while (job.running) {
      await bridge.delay();
      if (!active()) return;
      const next = await bridge.status(epoch, false);
      if (!active()) return;
      if (!next || next.id !== id)
        throw Error(
          "음악 작업이 변경되었습니다. 저장된 결과는 보관함을 다시 열면 확인할 수 있습니다.",
        );
      job = next;
      bridge.publish(job);
    }
  } finally {
    // Completed records survive partial failure/cancellation, including a lost status response.
    if (active()) await bridge.refresh(epoch);
  }
}
