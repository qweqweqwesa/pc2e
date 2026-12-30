export interface FeedbackEntry {
  id: number;
  message: string;
  at: number;
  count: number;
}
// In-memory, bounded, and free of account persistence. Repeated messages coalesce.
export function appendFeedback(
  entries: FeedbackEntry[],
  message: string,
  id: number,
  at: number,
): FeedbackEntry[] {
  const text = message.trim().slice(0, 6000);
  if (!text) return entries;
  const previous = entries.find((entry) => entry.message === text);
  return [
    {
      id,
      message: text,
      at,
      count: Math.min(1_000_000_000, (previous?.count ?? 0) + 1),
    },
    ...entries.filter((entry) => entry.message !== text),
  ].slice(0, 30);
}
