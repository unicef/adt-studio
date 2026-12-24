/**
 * Fixed-layout paragraph segment helpers.
 *
 * FL `[data-id]` paragraphs carry per-run styling on `data-segments` — JSON
 * mirroring `SectionTextSegment` in `@adt/types`. Two consumers in this
 * runtime walk that JSON:
 *
 *   - `features/audio/lib/word-highlight.ts` rebuilds nested styled spans
 *     inside each word wrapper during read-aloud, so word highlighting
 *     doesn't flatten the renderer's per-run colour / font / size.
 *
 *   - `features/language/runtime/i18n.ts` rebuilds the styled span tree
 *     after a translation swap (which otherwise pastes plain text into
 *     `innerHTML`).
 */

export interface Segment {
  text: string
  style?: Record<string, string>
}

export function parseSegments(attr: string | null): Segment[] | null {
  if (!attr) return null
  try {
    const parsed: unknown = JSON.parse(attr)
    if (!Array.isArray(parsed)) return null
    const out: Segment[] = []
    for (const s of parsed) {
      if (!s || typeof s !== "object" || typeof (s as Segment).text !== "string") return null
      out.push({ text: (s as Segment).text, style: (s as Segment).style })
    }
    return out
  } catch {
    return null
  }
}

export function styleToInline(style: Record<string, string> | undefined): string {
  if (!style) return ""
  return Object.entries(style)
    .map(([k, v]) => `${k}:${v}`)
    .join(";")
}
