export function readerSourcePrefix(label: string): string {
  return `/books/${label}/reader-source`
}

export function readerSourceKey(label: string): string[] {
  return ["books", label, "reader-source"]
}
