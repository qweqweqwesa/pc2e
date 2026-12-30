import { useSyncExternalStore } from "react";
import type { MusicProgress } from "./music-progress";
export const useMusicProgress = (clock: MusicProgress) =>
  useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
