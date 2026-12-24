import type { PageItem } from "./BookPageScreen"
import type { MarkKind, PageMark } from "./marks"

const ORDER: readonly MarkKind[] = ["failed", "check", "issue", "missing", "busy"]

/** What a page needs in words, from what its items need ("2 to check", "1 not translated"). */
export function marksOf(items: readonly PageItem[], words: Partial<Record<MarkKind, (count: number) => string>>): PageMark[] {
  return ORDER.flatMap((kind) => {
    const count = items.filter((item) => item.need?.mark.kind === kind).length
    const say = words[kind]
    return count > 0 && say ? [{ kind, count, words: say(count) }] : []
  })
}
