import {useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction} from "react";
import {createPortal} from "react-dom";

interface Item {key: string; ids: string[]}
interface Box {left: number; top: number; width: number; height: number}
interface Modifiers {shift: boolean; toggle: boolean; subtract: boolean}
interface Gesture {
  pointer: number; startX: number; startY: number; x: number; y: number;
  base: Set<string>; single?: string[]; scroll: HTMLElement; outer: HTMLElement | null; moved: boolean; modifiers: Modifiers;
}
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every(id => b.has(id));

// Background rubber-band selection. Dragging an item itself retains the normal
// playlist/queue transfer. Alt-drag can start over an item to subtract a region.
export function MusicSelectionSurface({items, selected, setSelected, layout, children}: {
  items: Item[]; selected: Set<string>; setSelected: Dispatch<SetStateAction<Set<string>>>;
  layout: "rows" | "grid"; children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const [box, setBox] = useState<Box | null>(null);
  const latest = useRef({items, selected, setSelected, layout});
  latest.current = {items, selected, setSelected, layout};

  function paint() {
    const g = gesture.current, element = root.current;
    if (!g || !g.moved || !element) return;
    const anchorX = g.startX - g.scroll.scrollLeft, anchorY = g.startY - g.scroll.scrollTop - (g.outer?.scrollTop ?? 0);
    const rect = {left: Math.min(anchorX, g.x), top: Math.min(anchorY, g.y), width: Math.abs(anchorX-g.x), height: Math.abs(anchorY-g.y)};
    setBox(previous => previous && previous.left === rect.left && previous.top === rect.top && previous.width === rect.width && previous.height === rect.height ? previous : rect);
    const hits = new Set<string>();
    const {items: currentItems, layout: currentLayout} = latest.current;
    if (currentLayout === "rows") {
      const list = element.querySelector<HTMLElement>(".windowed-list");
      if (list) {
        const bounds = list.getBoundingClientRect();
        if (rect.left < bounds.right && rect.left + rect.width > bounds.left) {
          // WindowedList uses 68px rows. Calculate the entire index range,
          // including unmounted rows, rather than selecting rendered DOM only.
          const first = Math.max(0, Math.floor((rect.top - bounds.top + list.scrollTop) / 68));
          const last = Math.min(currentItems.length - 1, Math.floor((rect.top + rect.height - bounds.top + list.scrollTop - 0.01) / 68));
          for (let i=first; i<=last; i++) for (const id of currentItems[i].ids) hits.add(id);
        }
      }
    } else {
      const byKey = new Map(currentItems.map(item => [item.key, item.ids]));
      for (const tile of element.querySelectorAll<HTMLElement>(".music-album-tile[data-select-key]")) {
        const bounds = tile.getBoundingClientRect();
        if (rect.left < bounds.right && rect.left + rect.width > bounds.left && rect.top < bounds.bottom && rect.top + rect.height > bounds.top)
          for (const id of byKey.get(tile.dataset.selectKey ?? "") ?? []) hits.add(id);
      }
    }
    const next = g.modifiers.subtract || g.modifiers.toggle || g.modifiers.shift ? new Set(g.base) : new Set<string>();
    for (const id of hits) {
      if (g.modifiers.subtract) next.delete(id);
      else if (g.modifiers.toggle && g.base.has(id)) next.delete(id);
      else next.add(id);
    }
    latest.current.setSelected(previous => sameSet(previous, next) ? previous : next);
  }
  function scrollFrame() {
    const g = gesture.current;
    if (!g || !g.moved) return;
    const viewport = g.scroll.getBoundingClientRect();
    const outerViewport = g.outer?.getBoundingClientRect();
    const top = Math.max(viewport.top, outerViewport?.top ?? 0);
    const bottom = Math.min(viewport.bottom, outerViewport?.bottom ?? innerHeight);
    const edge = 30;
    const dy = g.y < top + edge ? -Math.min(18, (top+edge-g.y)/2) : g.y > bottom-edge ? Math.min(18, (g.y-bottom+edge)/2) : 0;
    if (dy) {
      const previous = g.scroll.scrollTop;
      g.scroll.scrollTop += dy;
      if (g.scroll.scrollTop === previous && g.outer) g.outer.scrollTop += dy;
    }
    paint();
    frame.current = requestAnimationFrame(scrollFrame);
  }
  function finish(cancelled: boolean, restoreSelection = true) {
    const g = gesture.current;
    gesture.current = null;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    if (g) {
      if (cancelled) {
        if (restoreSelection) latest.current.setSelected(g.base);
      }
      else if (!g.moved && g.modifiers.subtract && g.single) latest.current.setSelected(new Set([...g.base].filter(id => !g.single!.includes(id))));
      else if (!g.moved && !g.modifiers.shift && !g.modifiers.toggle && !g.modifiers.subtract) latest.current.setSelected(new Set());
      suppressClick.current = g.moved || !!g.single;
      if (root.current?.hasPointerCapture(g.pointer)) root.current.releasePointerCapture(g.pointer);
    }
    setBox(null);
  }
  const finishRef = useRef(finish); finishRef.current = finish;
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && gesture.current) { event.preventDefault(); event.stopPropagation(); finishRef.current(true); }
    };
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("keydown", escape, true);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      gesture.current = null;
    };
  }, []);
  // Abort a gesture when navigation, filtering or a library update changes its items.
  const signature = useMemo(() => JSON.stringify(items.map(item => [item.key, item.ids])), [items]);
  useEffect(() => { if (gesture.current) finishRef.current(true, false); }, [signature]);
  return <div ref={root} className={`music-selection-surface is-${layout}`} tabIndex={0}
    aria-label={layout === "rows" ? "곡 선택 영역" : "앨범 선택 영역"}
    onKeyDown={event => {
      if ((event.target as HTMLElement).closest("input,textarea,select,[contenteditable]")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
        event.preventDefault(); event.stopPropagation();
        setSelected(new Set(items.flatMap(item => item.ids)));
      }
    }}
    onClickCapture={event => {
      if (suppressClick.current) { suppressClick.current = false; event.preventDefault(); event.stopPropagation(); }
    }}
    onPointerDown={event => {
      if (event.button !== 0 || event.pointerType === "touch" || !event.isPrimary) return;
      const target = event.target as HTMLElement;
      // A nested track surface handles its own events inside an expanded album.
      if (layout === "grid" && target.closest(".music-album-expansion")) return;
      const item = target.closest("[data-select-key]");
      if (item && (!event.altKey || event.shiftKey)) return;
      if (!item && target.closest("button,input,a,select,textarea,[contenteditable]")) return;
      if (item && target.closest("input,.track-row-control")) return;
      event.preventDefault(); event.stopPropagation();
      suppressClick.current = false;
      const element = event.currentTarget;
      const scroll = layout === "rows" ? element.querySelector<HTMLElement>(".windowed-list") : element.closest<HTMLElement>(".module-pane");
      if (!scroll) return;
      element.focus({preventScroll: true});
      const pane = element.closest<HTMLElement>(".module-pane");
      const outer = pane && pane !== scroll ? pane : null;
      gesture.current = {pointer: event.pointerId, startX: event.clientX+scroll.scrollLeft, startY: event.clientY+scroll.scrollTop+(outer?.scrollTop ?? 0),
        x: event.clientX, y: event.clientY, base: new Set(selected), outer, single: item ? items.find(candidate => candidate.key === (item as HTMLElement).dataset.selectKey)?.ids : undefined, scroll, moved: false,
        modifiers: {shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey, subtract: event.altKey}};
      element.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      const g = gesture.current;
      if (!g || event.pointerId !== g.pointer) return;
      event.preventDefault(); event.stopPropagation();
      g.x = event.clientX; g.y = event.clientY;
      g.modifiers = {shift: event.shiftKey, toggle: event.ctrlKey || event.metaKey, subtract: event.altKey};
      if (!g.moved && Math.hypot(g.x-(g.startX-g.scroll.scrollLeft), g.y-(g.startY-g.scroll.scrollTop-(g.outer?.scrollTop ?? 0))) >= 4) {
        g.moved = true; frame.current = requestAnimationFrame(scrollFrame);
      }
      paint();
    }}
    onPointerUp={event => { if (gesture.current?.pointer === event.pointerId) { event.stopPropagation(); finish(false); } }}
    onPointerCancel={() => finish(true)}
    onLostPointerCapture={() => { if (gesture.current) finish(true); }}>
    {children}
    {box && createPortal(<div className="music-selection-marquee" aria-hidden="true" style={box} />, document.body)}
  </div>;
}
