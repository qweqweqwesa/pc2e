import { useCallback, useState } from "react";
import {
  move,
  timeline,
  visit,
  type LocationState,
  type View,
} from "./history";

export function useSectionNavigation<K extends string>(
  start: Pick<LocationState<K>, "module" | "view" | "packID">,
) {
  const [state, setState] = useState(() => {
    const current = {
      ...start,
      filter: start.module === "music" ? "recent" : "all",
      detail: null,
      page: 0,
    };
    const home = timeline<K>({ ...current, view: "home", packID: "packs" });
    return visit(home, current);
  });
  const current = state.entries[state.index];
  const show = useCallback(
    (view: Exclude<View, "library">, packID = "packs") => {
      setState((s) => visit(s, { ...s.entries[s.index], view, packID }));
    },
    [],
  );
  const update = useCallback(
    (
      module: K,
      filter?: string,
      detail: string | null = null,
      page = 0,
      within = false,
    ) => {
      setState((s) => {
        const active = s.entries[s.index];
        if (within && (active.view !== "library" || active.module !== module))
          return s;
        if (filter === undefined) {
          for (let i = s.index; i >= 0; i--) {
            const last = s.entries[i];
            if (last.view === "library" && last.module === module)
              return visit(s, last);
          }
        }
        return visit(s, {
          view: "library",
          packID: "packs",
          module,
          filter:
            module === "music" && (!filter || filter === "all")
              ? "recent"
              : (filter ?? "all"),
          detail,
          page: Number.isFinite(page) ? Math.max(0, Math.floor(page)) : 0,
        });
      });
    },
    [],
  );
  const within = useCallback(
    (module: K, filter: string, detail: string | null = null, page = 0) =>
      update(module, filter, detail, page, true),
    [update],
  );
  const reset = useCallback((module: K) => update(module, "all"), [update]);
  const back = useCallback(() => setState((s) => move(s, -1)), []);
  const forward = useCallback(() => setState((s) => move(s, 1)), []);
  return {
    current,
    show,
    within,
    reset,
    back,
    forward,
    navigate: update,
    canBack: state.index > 0,
    canForward: state.index + 1 < state.entries.length,
  };
}
