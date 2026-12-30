import {useState, type ReactNode} from "react";
import { itemMenuPosition } from "./Controls";
import { Icon, type IconName } from "./Icon";
export interface SidebarItem {
  id: string;
  title: string;
  icon: IconName;
  nested?: boolean;
}
export interface SidebarGroup {
  title: string;
  items: SidebarItem[];
  action?: ReactNode;
}
export function SidebarCollections({
  id,
  label,
  groups,
  selected,
  onSelect,
  onItemContextMenu,
  hasItemContextMenu,
  canDropItem,
  onItemDrop,
}: {
  id: string;
  label: string;
  groups: SidebarGroup[];
  selected?: string;
  onSelect: (id: string) => void;
  onItemContextMenu?: (id: string) => void;
  hasItemContextMenu?: (id: string) => boolean;
  canDropItem?: (id: string, data: DataTransfer) => boolean;
  onItemDrop?: (id: string, data: DataTransfer) => void;
}) {
  const [dropItem, setDropItem] = useState<string | null>(null);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  return (
    <nav className="source-sections" id={id} aria-label={label}>
      {groups.map((group, index) => (
        <section className="source-group" aria-label={group.title} key={group.title}>
          <header>
            <button className="source-heading" aria-expanded={!folded.has(group.title)}
              aria-controls={id + "-" + index}
              onClick={() => setFolded(previous => {
                const next = new Set(previous);
                if (next.has(group.title)) next.delete(group.title);
                else next.add(group.title);
                return next;
              })}>
              <span>{group.title}</span>
              <Icon name={folded.has(group.title) ? "forward" : "down"} />
            </button>
            {group.action}
          </header>
          <div hidden={folded.has(group.title)} id={id + "-" + index}>
          {group.items.map((item) => (
            <button
              key={item.id}
              title={item.title}
              data-source={item.id}
              className={`source-entry ${item.nested ? "nested-folder" : ""} ${selected === item.id ? "selected" : ""} ${dropItem === item.id ? "is-music-drop-target" : ""}`}
              aria-current={selected === item.id ? "page" : undefined}
              onClick={() => onSelect(item.id)}
              onDragOver={event => {
                if (!canDropItem?.(item.id, event.dataTransfer)) return;
                event.preventDefault(); event.dataTransfer.dropEffect = "copy"; setDropItem(item.id);
              }}
              onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropItem(null); }}
              onDrop={event => {
                setDropItem(null);
                if (!canDropItem?.(item.id, event.dataTransfer)) return;
                event.preventDefault(); onItemDrop?.(item.id, event.dataTransfer);
              }}
              onDragEnd={() => setDropItem(null)}
              onKeyDown={onItemContextMenu && (!hasItemContextMenu || hasItemContextMenu(item.id)) ? (event) => {
                if (itemMenuPosition(event)) onItemContextMenu(item.id);
              } : undefined}
              onContextMenu={
                onItemContextMenu && (!hasItemContextMenu || hasItemContextMenu(item.id))
                  ? (event) => {
                      if (itemMenuPosition(event)) onItemContextMenu(item.id);
                    }
                  : undefined
              }
            >
              <Icon name={item.icon} />
              <span>{item.title}</span>
            </button>
          ))}
          </div>
        </section>
      ))}
    </nav>
  );
}
