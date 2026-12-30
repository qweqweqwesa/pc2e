import { useSyncExternalStore } from "react";
export type AudioMeter = {
  inputDb: number;
  outputDb: number;
  peakDb: number;
  gainDb: number;
};
const listeners = new Set<() => void>(),
  demandListeners = new Set<() => void>();
let meter: AudioMeter = {
  inputDb: -120,
  outputDb: -120,
  peakDb: -120,
  gainDb: 0,
};
export function hasMeterConsumers() {
  return listeners.size > 0 && !document.hidden;
}
export function subscribeMeterDemand(fn: () => void) {
  demandListeners.add(fn);
  return () => {
    demandListeners.delete(fn);
  };
}
const demandChanged = () => demandListeners.forEach((fn) => fn());
export function publishMeter(value: AudioMeter) {
  if (
    !hasMeterConsumers() ||
    !Object.values(value).every(
      (n) => Number.isFinite(n) && n >= -120 && n <= 60,
    )
  )
    return;
  meter = value;
  listeners.forEach((fn) => fn());
}
const subscribeMeter = (fn: () => void) => {
  listeners.add(fn);
  demandChanged();
  return () => {
    listeners.delete(fn);
    demandChanged();
  };
};
const getMeter = () => meter;
export const useAudioMeter = () =>
  useSyncExternalStore(subscribeMeter, getMeter);
