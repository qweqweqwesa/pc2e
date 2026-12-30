import { useRef } from "react";
import { savePreference } from "../lib/appearance";

const clampWidth = (value: number) => Math.min(320, Math.max(176, Math.round(value)));

export function LibraryDivider({ width, onChange }: {
  width: number;
  onChange: (width: number) => void;
}) {
  const drag = useRef<{ id: number; x: number; initial: number } | null>(null);
  const commit = (value: number) => {
    const size = clampWidth(value);
    onChange(size);
    savePreference("library.width", String(size));
  };
  return <div className="library-divider" role="separator" tabIndex={0}
    aria-label="사이드바 너비" aria-orientation="vertical" aria-valuemin={176}
    aria-valuemax={320} aria-valuenow={width} title="드래그하여 너비 조절 · 두 번 클릭하여 초기화"
    onDoubleClick={() => commit(185)}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, initial: width };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (start?.id === event.pointerId) onChange(clampWidth(start.initial + event.clientX - start.x));
    }}
    onPointerUp={event => {
      const start = drag.current;
      if (start?.id !== event.pointerId) return;
      drag.current = null;
      commit(start.initial + event.clientX - start.x);
    }}
    onLostPointerCapture={() => {
      if (drag.current) onChange(drag.current.initial);
      drag.current = null;
    }}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const step = event.shiftKey ? 24 : 8;
      const sizes: Record<string, number> = {
        ArrowLeft: width - step, ArrowRight: width + step, Home: 176, End: 320, Enter: 185,
      };
      if (!Object.hasOwn(sizes, event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      commit(sizes[event.key]);
    }}
  />;
}
