import { useState, useLayoutEffect, useRef, type ReactNode } from "react";
export function WindowedList<T>({
  items,
  height = 68,
  render,
  className = "",
  viewportHeight = 680,
  activeIndex,
  focusRequest,
}: {
  items: T[];
  height?: number;
  render: (item: T, index: number) => ReactNode;
  className?: string;
  viewportHeight?: number;
  activeIndex?: number;
  focusRequest?: { index: number };
}) {
  const ref = useRef<HTMLDivElement>(null),
    [top, setTop] = useState(0);
  const fulfilledFocus = useRef<typeof focusRequest>(undefined);
  const targetIndex = focusRequest?.index ?? activeIndex;
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && targetIndex !== undefined && targetIndex >= 0 && targetIndex < items.length) {
      const y = targetIndex * height;
      if (y < el.scrollTop) el.scrollTop = y;
      else if (y + height > el.scrollTop + el.clientHeight)
        el.scrollTop = y + height - el.clientHeight;
      setTop(el.scrollTop);
    }
  }, [targetIndex, focusRequest, height, items.length]);
  const start = Math.max(0, Math.floor(top / height) - 5),
    end = Math.min(items.length, start + 24);
  useLayoutEffect(() => {
    if (!focusRequest || fulfilledFocus.current === focusRequest) return;
    const { index } = focusRequest;
    if (index < start || index >= end) return;
    const row = ref.current?.querySelector<HTMLElement>(`[data-row-index="${index}"]`);
    if (row) {
      fulfilledFocus.current = focusRequest;
      row.focus({ preventScroll: true });
    }
  }, [focusRequest, start, end]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (
      el &&
      el.scrollTop > Math.max(0, items.length * height - el.clientHeight)
    ) {
      el.scrollTop = 0;
      setTop(0);
    }
  }, [items.length, height]);
  return (
    <div
      ref={ref}
      className={`windowed-list ${className}`}
      style={{
        height: Math.min(
          viewportHeight,
          Math.max(height, items.length * height),
        ),
        overflow: "auto",
      }}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
    >
      <div aria-hidden style={{ height: start * height }} />
      {items.slice(start, end).map((item, i) => (
        <div key={start + i} style={{ height }}>
          {render(item, start + i)}
        </div>
      ))}
      <div
        aria-hidden
        style={{ height: Math.max(0, (items.length - end) * height) }}
      />
    </div>
  );
}
