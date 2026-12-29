import { invoke } from "@tauri-apps/api/core";
import { isDesktop } from "../../lib/desktop";
import { useNativeJournalStats, useNativeSearch } from "../../lib/native-browse";
import { JournalRow } from "./JournalRow";
import { JournalStatistics } from "./JournalStatistics";
import { journalStatusChange } from "../../lib/native-features";
import { memo, type MouseEvent, type KeyboardEvent } from "react";
import type { JournalSelectionAction } from "../../core/repository";
import type { SearchTarget } from "../../lib/unified-search";
import { equalSnapshotValue } from "../../lib/snapshot-equality";
import { useState, useEffect, useRef, useMemo } from "react";
import { MoreResults } from "../../components/MoreResults";
import { Empty, Modal, IconButton, Menu } from "../../components/Controls";
import { Icon } from "../../components/Icon";
import {
  changeJournalSelection,
  collectionStore,
  getDataStatus,
  useRecordList,
} from "../../core/data-store";
import {
  JOURNAL_KINDS,
  JOURNAL_STATUSES,
  journalFields,
  validateJournal,
  type JournalStatus,
  journalCsv,
  journalCsvRows,
  journalAddedLabel,
  journalNumbers,
  journalChanges,
  journalStats,
  journalSearchText,
  selectJournal,
  type JournalEntry,
  type JournalFields,
} from "../../lib/journal";
import {
  journalDuplicates,
  journalDuplicateIds,
} from "../../lib/journal-batch";
import { JournalBatch } from "./JournalBatch";
import { JournalEditor } from "./JournalEditor";
import { downloadText } from "../../lib/playlist-transfer";
import "./journal.css";
const quickStatuses = Object.entries(JOURNAL_STATUSES) as [JournalStatus, string][];
const sortOptions = [
  ["original", "추가 순서"], ["reverse", "추가 순서 역순"], ["added", "최근 추가순"],
  ["date", "감상 날짜순"], ["title", "이름순"], ["rating", "별점순"],
] as const;
const emptySelection = new Set<string>();
const journalActionLabel = {
  trash: "휴지통으로 이동",
  restore: "복원",
  purge: "완전 삭제",
};
function JournalModuleView({
  query = "",
  target,
  navigationFilter,
  onNavigationFilter,
  navigationDetail,
  onNavigationDetailChange,
}: {
  navigationDetail?: string | null;
  onNavigationDetailChange?: (id: string | null) => void;
  navigationFilter?: string;
  onNavigationFilter?: (value: string) => void;
  query?: string;
  target?: SearchTarget;
}) {
  const [allEntries] = useRecordList<JournalEntry>("journal");
  const [showTrash,setShowTrash]=useState(false);
  const entries=useMemo(()=>allEntries.filter(entry=>showTrash ? entry.deleted===true:!entry.deleted),[allEntries,showTrash]);
  const [actionsMenu, setActionsMenu] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const actionsButton = useRef<HTMLButtonElement | null>(null);
  const closeActions = () => {
    setActionsMenu(null);
    actionsButton.current?.focus();
  };
  const [kind, setKind] = useState(""),
    [status, setStatus] = useState(""),
    [localFavorite, setLocalFavorite] = useState(false),
    [tag, setTag] = useState(""),
    [sort, setSort] = useState("original");
  const favorite =
    navigationFilter === undefined
      ? localFavorite
      : navigationFilter === "favorites";
  const setFavorite = (value: boolean | ((old: boolean) => boolean)) => {
    const next = typeof value === "function" ? value(favorite) : value;
    if (onNavigationFilter) onNavigationFilter(next ? "favorites" : "all");
    else setLocalFavorite(next);
  };
  const [editing, setEditing] = useState<{
    entry?: JournalEntry;
    epoch: string;
  } | null>(null);
  const [localViewing, setLocalViewing] = useState<{
    id: string;
    epoch: string;
  } | null>(null);
  const viewing =
    navigationDetail === undefined
      ? localViewing
      : navigationDetail
        ? { id: navigationDetail, epoch: getDataStatus().epoch }
        : null;
  const setViewing = (value: { id: string; epoch: string } | null) => {
    if (onNavigationDetailChange) onNavigationDetailChange(value?.id ?? null);
    else setLocalViewing(value);
  };
  const [statistics, setStatistics] = useState(false);
  const [limit, setLimit] = useState(100);
  const current =
    viewing?.epoch === getDataStatus().epoch
      ? entries.find((entry) => entry.id === viewing.id)
      : undefined;
  useEffect(() => {
    if (viewing && (!current || viewing.epoch !== getDataStatus().epoch))
      setViewing(null);
  }, [current, viewing]);
  useEffect(() => setLimit(100), [query, kind, status, tag, favorite, sort]);
  const [batch, setBatch] = useState(false),
    [duplicatesOnly, setDuplicatesOnly] = useState(false);
  const numbers = useMemo(() => journalNumbers(entries), [entries]);
  const [duplicatesWindow, setDuplicatesWindow] = useState(false);
  const filterLabels = [kind, status ? JOURNAL_STATUSES[status as JournalStatus] : "", tag ? `#${tag}` : "", favorite ? "즐겨찾기" : "", duplicatesOnly ? "중복 후보" : ""].filter(Boolean);
  const hasFilters = filterLabels.length > 0;
  const sortLabel = sort === "original" ? "" : sortOptions.find(([value]) => value === sort)?.[1];
  function clearFilters() {
    setKind("");
    setStatus("");
    setTag("");
    setFavorite(false);
    setDuplicatesOnly(false);
  }
  const duplicateIds = useMemo(() => journalDuplicateIds(entries), [entries]);
  const [year, setYear] = useState(new Date().getFullYear());
  const store = collectionStore("journal");
  const epoch = getDataStatus().epoch;
  useEffect(() => setDuplicatesWindow(false), [epoch]);
  const nativeStats = useNativeJournalStats(entries, year, statistics);
  const stats = useMemo(
    () => statistics ? nativeStats ?? journalStats(entries, year) : undefined,
    [statistics, entries, year, nativeStats],
  );
  const tags = useMemo(() => {
    const values = new Set<string>();
    for (const entry of entries) for (const value of entry.tags ?? []) values.add(value);
    return [...values].sort((a, b) => a.localeCompare(b, "ko"));
  }, [entries]);
  const years = useMemo(() => {
    if (!statistics) return [];
    const values = new Set([new Date().getFullYear(), year]);
    for (const entry of entries) {
      if (!entry.completedDate) continue;
      const value = Number(entry.completedDate.slice(0, 4));
      if (Number.isFinite(value)) values.add(value);
    }
    return [...values].sort((a, b) => b - a);
  }, [statistics, entries, year]);
  const hasQuery = Boolean(query.trim());
  const journalIndex = useMemo(() => hasQuery
    ? entries.map((entry) => ({ id: entry.id, text: journalSearchText(entry) })) : [],
    [entries, hasQuery]);
  const nativeMatches = useNativeSearch(journalIndex, query);
  const visible = useMemo(() => selectJournal(entries, {
    kind, status, favorite, tag, sort, query,
  }, nativeMatches).filter(e => !duplicatesOnly || duplicateIds.has(e.id)), [
    entries, kind, status, favorite, tag, sort, query, duplicatesOnly, duplicateIds, nativeMatches,
  ]);
  const selectionScope = JSON.stringify([epoch, showTrash, kind, status, favorite, tag, query, duplicatesOnly]);
  const [selection, setSelection] = useState<{ scope: string; ids: Set<string>; anchor?: string }>();
  const [rowMenu, setRowMenu] = useState<{ scope: string; id: string; x: number; y: number; trigger: HTMLButtonElement }>();
  const [request, setRequest] = useState<{ scope: string; action: JournalSelectionAction; entries: JournalEntry[] }>();
  const [statusTarget, setStatusTarget] = useState<{ scope: string; entry: JournalEntry }>();
  const activeStatusTarget = statusTarget?.scope === selectionScope ? statusTarget.entry : undefined;
  const [changing, setChanging] = useState(false);
  const changeInFlight = useRef(false);
  const [selectionError, setSelectionError] = useState("");
  async function exportJournal(entries: JournalEntry[]) {
    try {
      const csv = isDesktop ? await invoke<string>("core_journal_csv", { rows: journalCsvRows(entries) })
        : journalCsv(entries);
      if (epoch === getDataStatus().epoch) downloadText(csv, "감상기록.csv", "text/csv;charset=utf-8");
    } catch (error) {
      if (epoch === getDataStatus().epoch) setSelectionError(error instanceof Error ? error.message : String(error));
    }
  }
  const activeSelection = selection?.scope === selectionScope ? selection : undefined;
  const selected = activeSelection?.ids ?? emptySelection;
  const selectedEntries = useMemo(
    () => selected.size ? visible.filter(entry => selected.has(entry.id)) : [],
    [visible, selected],
  );
  const activeRequest = request?.scope === selectionScope ? request : undefined;
  const menuEntry = rowMenu?.scope === selectionScope ? visible.find(entry => entry.id === rowMenu.id) : undefined;
  useEffect(() => {
    setSelection(undefined);
    setRequest(undefined);
    setStatusTarget(undefined);
    setRowMenu(undefined);
    setSelectionError("");
  }, [selectionScope]);

  function selectAll() {
    setSelection({ scope: selectionScope, ids: new Set(visible.map(entry => entry.id)) });
  }
  function toggleSelection(id: string, range: boolean) {
    const ids = new Set(selected);
    const start = range ? visible.findIndex(entry => entry.id === activeSelection?.anchor) : -1;
    const end = visible.findIndex(entry => entry.id === id);
    if (start >= 0 && end >= 0) {
      for (const entry of visible.slice(Math.min(start, end), Math.max(start, end) + 1)) ids.add(entry.id);
    } else if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    setSelection({ scope: selectionScope, ids, anchor: start >= 0 ? activeSelection?.anchor : id });
  }
  function openRowMenu(event: MouseEvent<HTMLLIElement> | KeyboardEvent<HTMLButtonElement>, id: string) {
    event.preventDefault();
    setActionsMenu(null);
    const trigger = event.currentTarget instanceof HTMLButtonElement
      ? event.currentTarget : event.currentTarget.querySelector<HTMLButtonElement>(".journal-row-open");
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const mouse = "clientX" in event && (event.clientX || event.clientY);
    setRowMenu({ scope: selectionScope, id, x: mouse ? event.clientX : rect.left, y: mouse ? event.clientY : rect.bottom, trigger });
  }
  function closeRowMenu() {
    setRowMenu(undefined);
    rowMenu?.trigger.focus();
  }
  function askChange(action: JournalSelectionAction, targets: JournalEntry[]) {
    if (targets.length) {
      setSelectionError("");
      setRequest({ scope: selectionScope, action, entries: targets });
    }
  }
  async function applyChange() {
    if (!activeRequest || changeInFlight.current) return;
    changeInFlight.current = true;
    setChanging(true);
    try {
      await changeJournalSelection(activeRequest.entries, activeRequest.action, epoch);
      setSelection(undefined);
    } catch (error) {
      setSelectionError(error instanceof Error ? error.message : String(error));
    } finally {
      changeInFlight.current = false;
      setChanging(false);
      setRequest(undefined);
    }
  }
  async function changeStatus(entry: JournalEntry, status: JournalStatus) {
    try {
      function checkBaseline() {
        const dataStatus = getDataStatus();
        if (!dataStatus.ready || dataStatus.epoch !== epoch || entry.deleted ||
            !equalSnapshotValue(store.getSnapshot().find((item) => item.id === entry.id), entry))
          throw Error("감상기록이 변경되었습니다. 최신 기록에서 다시 시도하세요.");
      }
      checkBaseline();
      const fields = journalFields(entry);
      if (fields.status !== status) {
        const patch = await journalStatusChange(fields, status);
        checkBaseline();
        validateJournal({ ...fields, ...patch });
        store.patch(entry.id, patch, entry);
      }
      setSelectionError("");
      setStatusTarget((target) => target?.entry === entry ? undefined : target);
    } catch (error) {
      if (getDataStatus().epoch === epoch) setSelectionError(error instanceof Error ? error.message : String(error));
    }
  }
  function checkCurrent() {
    const s = getDataStatus();
    if (!s.ready || s.epoch !== editing?.epoch)
      throw Error("계정이 변경되었습니다. 창을 닫고 다시 열어 주세요.");
    if (editing.entry) {
      const current = store
        .getSnapshot()
        .find((e) => e.id === editing.entry!.id);
      if (!current || JSON.stringify(current) !== JSON.stringify(editing.entry))
        throw Error(
          "다른 창에서 변경된 기록입니다. 창을 닫고 최신 내용을 다시 열어 주세요.",
        );
    }
  }
  function save(value: JournalFields) {
    checkCurrent();
    const matches = journalDuplicates(
      store.getSnapshot() as unknown as JournalEntry[],
      value,
      editing!.entry?.id,
    );
    if (
      matches.length &&
      !confirm(
        `같은 분류와 제목의 기록이 ${matches.length}개 있습니다. 별도 기록으로 저장할까요?\n${matches
          .slice(0, 5)
          .map((e) =>
            [e.title, e.creator, e.completedDate].filter(Boolean).join(" · "),
          )
          .join("\n")}`,
      )
    )
      return;
    const complete = { ...editing!.entry, ...value };
    if (new TextEncoder().encode(JSON.stringify(complete)).length > 700000)
      throw Error("기록이 700KB를 넘습니다. 기록 내용을 줄여 주세요.");
    if (editing!.entry) {
      const patch = journalChanges(journalFields(editing!.entry), value);
      if (Object.keys(patch).length)
        store.patch(editing!.entry.id, patch, editing!.entry);
    } else store.create({ id: crypto.randomUUID(), ...value });
    setEditing(null);
  }
  const open = (entry?: JournalEntry) => {
    if(!entry)setShowTrash(false);
    setEditing({ entry, epoch: getDataStatus().epoch });
  };
  const searchConsumed = useRef(0);
  useEffect(() => {
    if (!target || searchConsumed.current === target.nonce) return;
    const entry = entries.find((e) => e.id === target.id);
    if (!entry) return;
    searchConsumed.current = target.nonce;
    setViewing({ id: entry.id, epoch: getDataStatus().epoch });
  }, [target, entries]);
  return (
    <main className="module-pane journal-module" onKeyDown={event => {
      const target = event.target as HTMLElement;
      if (current || editing || statistics || duplicatesWindow || batch || actionsMenu || menuEntry || activeRequest || activeStatusTarget ||
          !visible.length || target.closest("input,textarea,select,[contenteditable]")) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
        event.preventDefault();
        selectAll();
      }
      if (event.key === "Escape" && activeSelection) setSelection(undefined);
    }}>
      {viewing && current ? (
        <>
          <header className="module-header">
            <div className="module-heading">
              {onNavigationDetailChange ? (
                <h1>감상 기록</h1>
              ) : (
                <button className="secondary" onClick={() => setViewing(null)}>
                  <Icon name="back" />
                  감상 보관함
                </button>
              )}
            </div>
            <div className="journal-header-actions">
              <button
                className="secondary"
                onClick={() => {
                  if (viewing.epoch === getDataStatus().epoch) open(current);
                }}
              >
                편집
              </button>
              {!current.deleted && <button className="secondary" onClick={() => exportJournal([current])}>CSV 내보내기</button>}
              {current.deleted && <button className="secondary" onClick={()=>{if(viewing.epoch===getDataStatus().epoch)store.patch(current.id,{deleted:false},current);}}>복원</button>}
            </div>
          </header>
          {selectionError && <p role="alert">{selectionError}</p>}
          <article className="journal-detail">
            <header>
              {current.artwork ? <img className="journal-detail-artwork" src={current.artwork} alt="" /> : (
                <span className="journal-detail-artwork journal-artwork-placeholder" aria-hidden="true"><Icon name="video" scale="artwork" /></span>
              )}
              <div>
                <h2>{current.title}</h2>
                {current.creator && <p className="journal-detail-creator">{current.creator}</p>}
                <p className="journal-detail-category">{current.kind}{current.favorite && " · 즐겨찾기"}</p>
              </div>
            </header>
            <section className="journal-detail-section">
              <h3>감상</h3>
              <dl>
                <div>
                  <dt>상태</dt>
                  <dd>{current.deleted ? JOURNAL_STATUSES[current.status ?? "unknown"] : (
                    <select aria-label="감상 상태 변경" value={current.status ?? "unknown"}
                      onChange={(event) => void changeStatus(current, event.target.value as JournalStatus)}>
                      {quickStatuses.map(([status, label]) => <option key={status} value={status}>{label}</option>)}
                    </select>
                  )}</dd>
                </div>
                <div><dt>별점</dt><dd>{current.rating ? `${current.rating}점` : "미평가"}</dd></div>
                {current.startDate && <div><dt>감상 시작</dt><dd>{current.startDate}</dd></div>}
                {current.completedDate && <div><dt>감상 완료</dt><dd>{current.completedDate}</dd></div>}
              </dl>
            </section>
            <section className="journal-detail-section">
              <h3>기록 정보</h3>
              <dl>
                {numbers.has(current.id) && (
                <div>
                  <dt>번호</dt>
                  <dd>{numbers.get(current.id)}</dd>
                </div>
                )}
                {current.addedAt && (
                  <div>
                    <dt>추가 날짜</dt>
                    <dd>{journalAddedLabel(current.addedAt)}</dd>
                  </div>
                )}
                {(
                  [
                    ["episodes", "본편 화수"],
                    ["ova", "OVA"],
                    ["oad", "OAD"],
                    ["sp", "SP"],
                  ] as const
                ).map(([k, label]) =>
                  current[k] ? (
                    <div key={k}>
                      <dt>{label}</dt>
                      <dd style={{ whiteSpace: "pre-wrap" }}>{current[k]}</dd>
                    </div>
                  ) : null,
                )}
                {!!current.tags?.length && (
                  <div>
                    <dt>태그</dt>
                    <dd>{current.tags.map((tag) => `#${tag}`).join(" ")}</dd>
                  </div>
                )}
              </dl>
            </section>
            {current.memo && <section className="journal-detail-section journal-detail-memo"><h3>짧은 메모</h3><p>{current.memo}</p></section>}
          </article>
        </>
      ) : (
        <>
          <header className="module-header">
            <div className="module-heading">
              <h1>{showTrash ? "최근 삭제된 항목" : "감상 보관함"}</h1>
            </div>
            <div className="journal-header-actions">
              <button
                type="button"
                className="icon-button"
                aria-label="감상 기록 더보기"
                title="감상 기록 더보기"
                aria-haspopup="menu"
                aria-expanded={!!actionsMenu}
                onClick={(event) => {
                  actionsButton.current = event.currentTarget;
                  const rect = event.currentTarget.getBoundingClientRect();
                  setActionsMenu(
                    actionsMenu
                      ? null
                      : { x: rect.right - 220, y: rect.bottom + 8 },
                  );
                }}
              >
                <Icon name="ellipsis" />
              </button>
              <IconButton
                icon="plus"
                label="감상 기록 추가"
                onClick={() => open()}
              />
            </div>
          </header>
          {hasFilters&&<div className="active-filters" role="group" aria-label="적용 중인 필터">
            {kind&&<button onClick={()=>setKind("")} aria-label={kind+" 필터 해제"}>{kind} ×</button>}
            {status&&<button onClick={()=>setStatus("")} aria-label="진행 상태 해제">{JOURNAL_STATUSES[status as JournalStatus]} ×</button>}
            {tag&&<button onClick={()=>setTag("")} aria-label="태그 해제">#{tag} ×</button>}
            {favorite&&<button onClick={()=>setFavorite(false)}>즐겨찾기 ×</button>}
            <button onClick={clearFilters}>모두 지우기</button>
          </div>}
          <details className="journal-filter-panel">
            <summary>
              <span>필터 및 정렬</span>
              {(hasFilters || sortLabel) && <span className="journal-filter-summary">{[...filterLabels, sortLabel].filter(Boolean).join(" · ")}</span>}
            </summary>
            <div className="journal-filters" aria-label="기록 필터">
              <label>
                <span>분류</span>
                <select
                  aria-label="분류 필터"
                  value={kind}
                  onChange={(e) => setKind(e.target.value)}
                >
                  <option value="">모든 분류</option>
                  {JOURNAL_KINDS.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>진행 상태</span>
                <select
                  aria-label="상태 필터"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                >
                  <option value="">모든 상태</option>
                  {Object.entries(JOURNAL_STATUSES).map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>태그</span>
                <select
                  aria-label="태그 필터"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                >
                  <option value="">모든 태그</option>
                  {[...new Set([...tags, ...(tag ? [tag] : [])])].map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
              </label>
              <button
                className={`secondary ${favorite ? "active" : ""}`}
                aria-pressed={favorite}
                onClick={() => setFavorite((v) => !v)}
              >
                <Icon name="star" />
                즐겨찾기
              </button>
              <label className="journal-sort">
                <span>정렬</span>
                <select
                  aria-label="기록 정렬"
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                >
                  {sortOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
            </div>
            <div className="journal-duplicate-controls">
              <button
                className="secondary"
                aria-label="중복 후보만 보기"
                aria-pressed={duplicatesOnly}
                onClick={() => setDuplicatesOnly((v) => !v)}
              >
                중복 후보 {duplicateIds.size}개
                {duplicatesOnly ? " · 보기 해제" : ""}
              </button>
            </div>
          </details>
          <div className={`journal-results${activeSelection ? " is-selecting" : ""}`}>
            {activeSelection ? <>
              <span role="status">{selectedEntries.length.toLocaleString("ko-KR")}개 선택</span>
              <button className="secondary" disabled={!visible.length} onClick={() => {
                if (selectedEntries.length === visible.length) setSelection({ scope: selectionScope, ids: new Set() });
                else selectAll();
              }}>{selectedEntries.length === visible.length && visible.length > 0 ? "선택 해제" : "전체 선택"}</button>
              {!showTrash && <button disabled={!selectedEntries.length} onClick={() => exportJournal(selectedEntries)}>선택 CSV 내보내기</button>}
              {showTrash && <button disabled={!selectedEntries.length} onClick={() => askChange("restore", selectedEntries)}>복원</button>}
              <button className="danger" disabled={!selectedEntries.length}
                onClick={() => askChange(showTrash ? "purge" : "trash", selectedEntries)}>
                {showTrash ? "완전 삭제" : "휴지통으로 이동"}
              </button>
            </> : <>
              <span>{visible.length.toLocaleString("ko-KR")}개 작품{query && ` · ‘${query}’`}</span>
              {hasFilters && <button onClick={clearFilters}>필터 초기화</button>}
            </>}
            {(activeSelection || visible.length > 0) && <button className="secondary"
              onClick={() => setSelection(activeSelection ? undefined : { scope: selectionScope, ids: new Set() })}>
              {activeSelection ? "완료" : "여러 개 선택"}
            </button>}
            {selectionError && <p role="alert">{selectionError}</p>}
          </div>
          {!visible.length ? (
            entries.length ? (
              <Empty icon="video" title="일치하는 작품이 없습니다" detail="검색어나 필터를 바꿔 보세요." />
            ) : showTrash ? (
              <Empty icon="trash" title="최근 삭제된 감상기록이 없습니다" />
            ) : (
              <Empty icon="video" title="감상기록이 없습니다">
                <button className="primary" onClick={() => open()}>작품 추가</button>
              </Empty>
            )
          ) : (
            <ul className="journal-list" aria-label="감상 기록 목록">
              {visible.slice(0, limit).map((e) => (
                <JournalRow
                  key={e.id}
                  entry={e}
                  number={numbers.get(e.id)}
                  duplicate={duplicateIds.has(e.id)}
                  selecting={!!activeSelection}
                  selected={selected.has(e.id)}
                  onContext={event => openRowMenu(event, e.id)}
                  onOpen={event => {
                    if (activeSelection || event.ctrlKey || event.metaKey || event.shiftKey) {
                      toggleSelection(e.id, event.shiftKey);
                    } else setViewing({ id: e.id, epoch: getDataStatus().epoch });
                  }}
                  onFavorite={() =>
                    store.patch(e.id, { favorite: !e.favorite }, e)
                  }
                />
              ))}
            </ul>
          )}
          <MoreResults
            shown={Math.min(limit, visible.length)}
            count={visible.length}
            label="감상 기록"
            onMore={() => setLimit((value) => value + 100)}
          />
        </>
      )}
      {stats && (
        <JournalStatistics stats={stats} year={year} years={years}
          onYearChange={setYear} onClose={() => setStatistics(false)} />
      )}
      {duplicatesWindow && (
        <Modal
          title="중복 후보 확인"
          onClose={() => setDuplicatesWindow(false)}
        >
          <p className="muted">
            같은 분류·제목의 기록입니다. 자동으로 합치거나 삭제하지 않습니다.
          </p>
          <ul>
            {entries
              .filter((e) => duplicateIds.has(e.id))
              .sort(
                (a, b) => (numbers.get(a.id) ?? 0) - (numbers.get(b.id) ?? 0),
              )
              .map((e) => (
                <li key={e.id}>
                  <button
                    onClick={() => {
                      setDuplicatesWindow(false);
                      setViewing({ id: e.id, epoch: getDataStatus().epoch });
                    }}
                  >
                    {numbers.get(e.id)} · {e.title} · {e.kind}
                  </button>
                </li>
              ))}
          </ul>
          {!duplicateIds.size && <p>중복 후보가 없습니다.</p>}
        </Modal>
      )}
      {batch && <JournalBatch onClose={() => setBatch(false)} />}
      {editing && (
        <JournalEditor
          entry={editing.entry}
          entries={entries}
          onClose={() => setEditing(null)}
          onSave={save}
          onDelete={() => {
            checkCurrent();
            if(editing.entry!.deleted) store.remove(editing.entry!.id);
            else store.patch(editing.entry!.id,{deleted:true});
            setViewing(null);
            setEditing(null);
          }}
        />
      )}
      {activeRequest && (
        <Modal title={journalActionLabel[activeRequest.action]} onClose={() => { if (!changeInFlight.current) setRequest(undefined); }}>
          <p>선택한 감상기록 {activeRequest.entries.length.toLocaleString("ko-KR")}개를 {journalActionLabel[activeRequest.action]}합니다.</p>
          {activeRequest.action === "purge" && <p>완전 삭제한 기록은 휴지통에서 복원할 수 없습니다.</p>}
          <footer>
            <button disabled={changing} onClick={() => setRequest(undefined)}>취소</button>
            <button className={activeRequest.action === "restore" ? "" : "danger"} disabled={changing} onClick={() => void applyChange()}>
              {changing ? "저장 중…" : journalActionLabel[activeRequest.action]}
            </button>
          </footer>
        </Modal>
      )}
      {activeStatusTarget && (
        <Modal title="감상 상태 변경" onClose={() => setStatusTarget(undefined)}>
          <p>{activeStatusTarget.title}</p>
          <form onSubmit={(event) => {
            event.preventDefault();
            const status = new FormData(event.currentTarget).get("status") as JournalStatus;
            void changeStatus(activeStatusTarget, status);
          }}>
            <select name="status" aria-label="감상 상태" defaultValue={activeStatusTarget.status ?? "unknown"}>
              {quickStatuses.map(([status, label]) => <option key={status} value={status}>{label}</option>)}
            </select>
            {selectionError && <p role="alert">{selectionError}</p>}
            <footer>
              <button type="button" onClick={() => setStatusTarget(undefined)}>취소</button>
              <button className="primary">변경</button>
            </footer>
          </form>
        </Modal>
      )}
      {rowMenu && menuEntry && (() => {
        const targets = selected.has(menuEntry.id) ? selectedEntries : [menuEntry];
        return <Menu x={rowMenu.x} y={rowMenu.y} onClose={closeRowMenu} items={[
          ...(targets.length === 1 ? [
            {label: "상세 보기", action: () => setViewing({ id: menuEntry.id, epoch })},
            ...(!showTrash ? [
              {label: "편집", action: () => open(menuEntry)},
              {label: "상태 변경…", action: () => {
                setSelectionError("");
                setStatusTarget({scope:selectionScope,entry:menuEntry});
              }},
            ] : []),
            {label: menuEntry.favorite ? "즐겨찾기 해제" : "즐겨찾기 추가",
              action: () => store.patch(menuEntry.id, { favorite: !menuEntry.favorite }, menuEntry)},
          ] : []),
          {label: selected.has(menuEntry.id) ? "이 기록 선택 해제" : "이 기록 선택", action: () => toggleSelection(menuEntry.id, false)},
          {label: "전체 선택", shortcut: "Ctrl+A", action: selectAll},
          ...(!showTrash ? [{label: "CSV 내보내기", action: () => exportJournal(targets)}] : []),
          ...(showTrash ? [{label: `복원 (${targets.length})`, action: () => askChange("restore", targets)}] : []),
          {label: `${showTrash ? "완전 삭제" : "휴지통으로 이동"} (${targets.length})`, danger: true, separator: true,
            action: () => askChange(showTrash ? "purge" : "trash", targets)},
        ]} />;
      })()}
      {actionsMenu && (
        <Menu
          {...actionsMenu}
          onClose={closeActions}
          items={[
            ...(!showTrash && visible.length ? [{label: "현재 목록 CSV 내보내기", action: () => exportJournal(visible)}] : []),
            {label: "감상 통계", icon: "chart", action: () => setStatistics(true)},
            {label:showTrash ? "감상 보관함":"최근 삭제된 항목",icon:"trash",action:()=>{setShowTrash(!showTrash);setViewing(null);setSelection(undefined);setSelectionError("");}},
            {
              label: "여러 작품 추가",
              icon: "plus",
              action: () => setBatch(true),
            },
            {
              label: "중복 후보 확인",
              icon: "search",
              action: () => setDuplicatesWindow(true),
            },
          ]}
        />
      )}
    </main>
  );
}

export const JournalModule = memo(JournalModuleView);
