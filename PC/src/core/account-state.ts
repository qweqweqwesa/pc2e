import { useSyncExternalStore } from "react";
import { isDesktop } from "../lib/desktop";
let state = {
  loading: isDesktop,
  booting: isDesktop,
  error: "",
  loginStage: "",
  uid: null as string | null,
  syncRemembered: false,
};
const listeners = new Set<() => void>();
export function updateAccount(patch: Partial<typeof state>) {
  const next = { ...state, ...patch };
  if (
    (Object.keys(next) as (keyof typeof state)[]).every((key) =>
      Object.is(next[key], state[key]),
    )
  )
    return;
  state = next;
  listeners.forEach((fn) => fn());
}
export function accountState() {
  return state;
}
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const getSnapshot = () => state;
export function useAccountState() {
  return useSyncExternalStore(subscribe, getSnapshot);
}
