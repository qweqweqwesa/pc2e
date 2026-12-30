import { useCallback, useRef, useState } from "react";
import { IconButton, Menu } from "../../components/Controls";
export type PlaylistCreation = "playlist" | "smart";
export interface PlaylistRequest {
  kind: PlaylistCreation;
  id: number;
}
export function PlaylistAddButton({
  disabled = false,
  onCreate,
}: {
  disabled?: boolean;
  onCreate: (kind: PlaylistCreation) => void;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const control = useRef<HTMLSpanElement>(null);
  const close = useCallback(() => {
    setMenu(undefined);
    control.current?.querySelector<HTMLButtonElement>("button")?.focus();
  }, []);
  return (
    <span className="playlist-add-control" ref={control}>
      <IconButton
        icon="plus"
        label="플레이리스트 추가"
        disabled={disabled}
        expanded={!!menu}
        onClick={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          setMenu(menu ? undefined : { x: rect.left, y: rect.bottom });
        }}
      />
      {menu && !disabled && (
        <Menu
          x={menu.x}
          y={menu.y}
          onClose={close}
          items={[
            {
              label: "새 플레이리스트",
              icon: "playlist",
              action: () => onCreate("playlist"),
            },
            {
              label: "새 스마트 플레이리스트",
              icon: "gear",
              action: () => onCreate("smart"),
            },
          ]}
        />
      )}
    </span>
  );
}
