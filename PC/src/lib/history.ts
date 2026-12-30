export type View = "home" | "library" | "drive" | "share" | "manage";
export type LocationState<K extends string> = {
  view: View;
  packID: string;
  module: K;
  filter: string;
  detail: string | null;
  page: number;
};
export function timeline<K extends string>(start: LocationState<K>) {
  return { entries: [start], index: 0 };
}
type Timeline<K extends string> = ReturnType<typeof timeline<K>>;
export function visit<K extends string>(
  state: Timeline<K>,
  next: LocationState<K>,
) {
  const current = state.entries[state.index];
  if (
    current.view === next.view &&
    current.packID === next.packID &&
    current.module === next.module &&
    current.filter === next.filter &&
    current.detail === next.detail &&
    current.page === next.page
  )
    return state;
  const entries = [...state.entries.slice(0, state.index + 1), next].slice(
    -100,
  );
  return { entries, index: entries.length - 1 };
}
export function move<K extends string>(state: Timeline<K>, delta: -1 | 1) {
  const index = state.index + delta;
  return index < 0 || index >= state.entries.length
    ? state
    : { ...state, index };
}
export function resolveStart<K extends string>(
  saved: string | null,
  enabled: K[],
  fallback: K,
  desktop: boolean,
  packs: string[],
) {
  const module = enabled.find((id) => id === saved) ?? fallback;
  const packID = saved?.startsWith("pack:") ? saved.slice(5) : "";
  const view: View =
    desktop && packID && packs.includes(packID)
      ? "drive"
      : desktop && saved === "share"
        ? "share"
        : enabled.some((id) => id === saved)
          ? "library"
          : "home";
  return { view, module, packID: view === "drive" ? packID : "packs" };
}
