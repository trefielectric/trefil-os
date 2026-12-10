// Keep leading zeros, letters and check digits. This comparison is only a
// navigation aid within the directory already authorized for this session.
function documentKey(input: string | null) {
  const value = (input ?? "")
    .trim()
    .toUpperCase()
    .replace(/[.\s-]/g, "");
  return /^[A-Z0-9]{5,}$/.test(value) && /[1-9]/.test(value) ? value : "";
}

export function relatedCards<T extends { key: string; doc: string | null }>(
  visible: T[],
  current: T,
): T[] {
  const key = documentKey(current.doc);
  return key
    ? visible.filter((c) => c.key !== current.key && documentKey(c.doc) === key)
    : [];
}

export function canOrder(status: string | null) {
  return !/^inactiv[oa]$/i.test(status?.trim() || "");
}
