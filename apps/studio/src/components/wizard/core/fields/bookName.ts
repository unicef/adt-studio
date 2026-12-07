const FALLBACK_LABEL = "book"

/** A book name from the PDF's name: accents dropped (ção → cao), anything else not allowed becomes a dash. */
export function suggestLabel(file: File) {
  return file.name
    .replace(/\.pdf$/i, "")
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a Unicode normalization form, never shown
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/^[^a-zA-Z0-9]+/, "")
    .slice(0, 64)
    // Windows drops trailing dots from folder names, so "story." would be the folder "story".
    .replace(/\.+$/, "")
}

/** Names are unique ignoring case, as the name field checks them. */
export function suggestUniqueLabel(file: File, existingLabels: string[]): string {
  const base = suggestLabel(file) || FALLBACK_LABEL
  const taken = new Set(existingLabels.map((l) => l.toLowerCase()))
  if (!taken.has(base.toLowerCase())) return base
  let i = 2
  while (taken.has(`${base}-${i}`.toLowerCase())) i++
  return `${base}-${i}`
}
