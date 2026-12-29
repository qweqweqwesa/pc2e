import {
  journalFields,
  validateJournal,
  type JournalEntry,
  type JournalFields,
} from "./journal.ts";
export function journalDuplicateKey(e: Pick<JournalEntry, "title" | "kind">) {
  return JSON.stringify([
    e.kind.normalize("NFKC").trim(),
    e.title.normalize("NFKC").toLocaleLowerCase("ko").replace(/[\p{White_Space}\uFEFF]+/gu, ""),
  ]);
}
export function journalDuplicates(
  entries: JournalEntry[],
  value: Pick<JournalEntry, "title" | "kind">,
  excludeId?: string,
) {
  if (!/[^\p{White_Space}\uFEFF]/u.test(value.title)) return [];
  const key = journalDuplicateKey(value);
  return entries.filter(
    (e) => !e.deleted && e.id !== excludeId && journalDuplicateKey(e) === key,
  );
}
export function journalDuplicateIds(entries: JournalEntry[]) {
  const groups = new Map<string, JournalEntry[]>();
  for (const e of entries) {
    if (e.deleted) continue;
    const k = journalDuplicateKey(e);
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  return new Set(
    [...groups.values()]
      .filter((g) => g.length > 1)
      .flatMap((g) => g.map((e) => e.id)),
  );
}
export interface JournalBatchRow {
  line: number;
  fields: JournalFields;
  error: string;
}
export function parseJournalBatch(
  text: string,
  defaults: JournalFields,
): JournalBatchRow[] {
  if (text.length > 100000) throw Error("일괄 입력은 10만 자까지 가능합니다.");
  const lines = text
    .split(/\r\n|\r|\n/)
    .map((text, i) => ({ text, line: i + 1 }))
    .filter((v) => v.text.trim());
  if (lines.length > 200) throw Error("한 번에 200개까지 추가할 수 있습니다.");
  if (!lines.length) throw Error("작품 이름을 한 줄에 하나씩 입력하세요.");
  return lines.map(({ text, line }) => {
    const cells = text.split("\t");
    const fields = {
      ...journalFields(),
      ...defaults,
      title: cells[0].trim(),
      creator: (cells[1] ?? "").trim(),
    };
    let error = "";
    try {
      if (cells.length > 2)
        throw Error("각 줄은 작품 이름과 작가·제작자 2열까지 입력하세요.");
      validateJournal(fields);
    } catch (e) {
      error = (e as Error).message;
    }
    return { line, fields, error };
  });
}
export function inspectJournalBatch(
  rows: JournalBatchRow[],
  existing: JournalEntry[],
) {
  const earlier: JournalBatchRow[] = [];
  return rows.map((row) => {
    const existingMatches = journalDuplicates(existing, row.fields);
    const inputMatches = earlier.filter(
      (r) => journalDuplicateKey(r.fields) === journalDuplicateKey(row.fields),
    );
    if (!row.error) earlier.push(row);
    const signature = JSON.stringify({
      key: journalDuplicateKey(row.fields),
      existing: existingMatches.map((e) => e.id).sort(),
      input: inputMatches.map((r) => r.line),
    });
    return {
      ...row,
      existingMatches,
      inputMatches,
      duplicate: existingMatches.length > 0 || inputMatches.length > 0,
      signature,
    };
  });
}
