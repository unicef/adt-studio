/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import type { SetupRecommendation } from "@adt/types"
import type { EngineClient } from "../../engine/client"

// Loaded through Vite (the JSON fixtures sit outside the TypeScript project).
const json = import.meta.glob<unknown>(["./story-real.json", "../../engine/fixtures/*.json"], { eager: true, import: "default" })
const story = json["./story-real.json"]
const textbook = json["../../engine/fixtures/textbook.json"]
const asksKind = json["../../engine/fixtures/asks-kind.json"]
const twoQuestions = json["../../engine/fixtures/two-questions.json"]

export const BOOKS = {
  story: { name: "Story (real run)", rec: story },
  textbook: { name: "Textbook (asks diagrams)", rec: textbook },
  "asks-kind": { name: "Asks the kind", rec: asksKind },
  "two-questions": { name: "Two questions", rec: twoQuestions },
} as const

export type BookId = keyof typeof BOOKS

/** Rough page count of a PDF (counts /Type /Page objects); good enough for the lab's sample PDFs. */
async function countPages(file: File): Promise<number> {
  const text = new TextDecoder("latin1").decode(await file.arrayBuffer())
  return Math.max(1, (text.match(/\/Type\s*\/Page[^s]/g) ?? []).length)
}

/** The fixture's page numbers folded onto the PDF the user dropped, so the pictures show real pages. */
function fit(rec: SetupRecommendation, n: number): SetupRecommendation {
  const p = (x: number) => ((x - 1) % n) + 1
  const r = structuredClone(rec)
  r.pageCount = n
  r.previewPage = p(r.previewPage)
  for (const f of r.facts) f.evidencePages = [...new Set(f.evidencePages.map(p))]
  if (r.pageRange) {
    r.pageRange.start = Math.min(r.pageRange.start, n)
    r.pageRange.end = Math.min(r.pageRange.end, n)
    r.pageRange.skipped = r.pageRange.skipped.filter((s) => s.to <= n)
  }
  if (r.pageLabels) r.pageLabels = r.pageLabels.filter((l) => l.page <= n)
  return r
}

/** A canned engine: answers after `delay` ms with the chosen book's recommendation. */
export function mockEngine(book: BookId, delay: number): EngineClient {
  return {
    async recommend(file, signal) {
      const n = await countPages(file)
      await new Promise<void>((resolve, reject) => {
        const t = window.setTimeout(resolve, delay)
        signal.addEventListener("abort", () => {
          window.clearTimeout(t)
          reject(new DOMException("aborted", "AbortError"))
        })
      })
      return fit(BOOKS[book].rec as unknown as SetupRecommendation, n)
    },
  }
}
