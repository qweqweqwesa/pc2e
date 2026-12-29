/** Full JSON payload comparison; transport revisions never hide changed/unknown fields. */
export function equalSnapshotValue(
  left: unknown,
  right: unknown,
  depth = 0,
): boolean {
  if (Object.is(left, right)) return true;
  if (
    depth > 128 ||
    left === null ||
    right === null ||
    typeof left !== "object" ||
    typeof right !== "object"
  )
    return false;
  if (Array.isArray(left) || Array.isArray(right))
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((value, index) =>
        equalSnapshotValue(value, right[index], depth + 1),
      )
    );
  const plain = (value: object) =>
    Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null;
  if (!plain(left) || !plain(right)) return false;
  const a = left as Record<string, unknown>,
    b = right as Record<string, unknown>,
    keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) && equalSnapshotValue(a[key], b[key], depth + 1),
    )
  );
}
export function reuseSnapshot<T>(previous: T[], next: T[]): T[] {
  if (previous === next) return previous;
  let changed = previous.length !== next.length;
  const result = next.map((value, index) => {
    const old = previous[index];
    if (index < previous.length && equalSnapshotValue(old, value)) return old;
    changed = true;
    return value;
  });
  return changed ? result : previous;
}
