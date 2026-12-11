/**
 * Lab `quizMock` and `easyReadMock` (dev only): made-up quizzes and Easy Read text for a book whose run
 * results are gone, so the results screens can be built and clicked through. Both answer their GET with a
 * document made from the book's pages and text catalog, and keep saves (PUT) in this tab: nothing reaches
 * the book. A reload starts from the made-up document again.
 */
import type { EasyReadResponse, EasyReadSectionBlock, QuizzesResponse, TextCatalogResponse, TocGenerationOutput, TocSection } from "@/api/client"
import { api } from "@/api/client"

export interface QuizMock {
  /** Pages per quiz (default 3). */
  pagesPerQuiz?: number
}

export interface EasyReadMock {
  /** Every Nth text is marked "Edited by you" (0: none). */
  editedEvery?: number
}

interface PageLike {
  pageId: string
  pageNumber: number
  textPreview?: string
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Saved documents of this tab, by book and route. */
const saved = new Map<string, { doc: unknown; version: number }>()

function parse(body: unknown): unknown {
  if (typeof body !== "string") return body
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

function firstWords(text: string, count: number): string {
  const words = text.replace(/\s+/g, " ").trim().split(" ")
  return words.slice(0, count).join(" ") + (words.length > count ? "…" : "")
}

/* eslint-disable lingui/no-unlocalized-strings -- made-up lab data, never shown outside the dev lab */
function mockQuizzes(pages: readonly PageLike[], every: number): NonNullable<QuizzesResponse["quizzes"]> {
  const quizzes = []
  for (let start = 0, index = 0; start < pages.length; start += every, index += 1) {
    const chunk = pages.slice(start, start + every)
    const last = chunk[chunk.length - 1]
    const topic = firstWords(chunk.map((page) => page.textPreview ?? "").join(" ") || `page ${last.pageNumber}`, 5)
    const answerIndex = index % 3
    const options = [0, 1, 2].map((option) => ({
      text: option === answerIndex ? `The part that starts with “${topic}”` : option === (answerIndex + 1) % 3 ? "A story about the sea" : "A list of numbers",
      explanation: option === answerIndex ? "✅ Yes! That is what these pages are about." : "❌ Not quite. Look again at the pages before this question.",
    }))
    quizzes.push({
      quizId: `qz${String(index + 1).padStart(3, "0")}`,
      quizIndex: index,
      afterPageId: last.pageId,
      pageIds: chunk.map((page) => page.pageId),
      question: `What do pages ${chunk[0].pageNumber}–${last.pageNumber} talk about?`,
      options,
      answerIndex,
      reasoning: "Lab mock: the question checks that the reader followed these pages.",
    })
  }
  return { generatedAt: new Date(0).toISOString(), language: "en", pagesPerQuiz: every, quizzes }
}

function mockEasyRead(pages: readonly PageLike[], catalog: TextCatalogResponse | null, mock: EasyReadMock): EasyReadResponse {
  const byPage = new Map<string, { id: string; text: string }[]>()
  for (const entry of catalog?.entries ?? []) {
    if (entry.text.length < 24) continue
    const pageId = entry.id.split("_")[0]
    byPage.set(pageId, [...(byPage.get(pageId) ?? []), entry])
  }
  let counter = 0
  const blocks: EasyReadSectionBlock[] = pages
    .filter((page) => byPage.has(page.pageId))
    .map((page) => {
      const sectionId = `${page.pageId}_sec001`
      return {
        pageId: page.pageId,
        pageNumber: page.pageNumber,
        sectionId,
        sectionIndex: 0,
        sectionType: "text",
        entries: (byPage.get(page.pageId) ?? []).map((entry) => {
          counter += 1
          const edited = !!mock.editedEvery && counter % mock.editedEvery === 0
          return {
            sourceId: entry.id,
            easyReadId: `er_${entry.id}`,
            originalText: entry.text,
            text: `${firstWords(entry.text, 8)} (simpler words)`,
            pageId: page.pageId,
            sectionId,
            sectionIndex: 0,
            ...(edited ? { source: "manual" as const } : { source: "ai" as const }),
          }
        }),
      }
    })
  // The lab mock's own source receipt: the mocked PUT does not check it.
  return { blocks, generatedAt: new Date(0).toISOString(), version: 1, sourceSignature: "lab-mock" }
}
/* eslint-enable lingui/no-unlocalized-strings */

/** `quizMock`: GET /quizzes made up from the pages; PUT kept in this tab. */
export function quizIntercept(book: string, mock: QuizMock, path: string, method: string, body?: unknown): Promise<unknown> | null {
  const route = `/books/${book}/quizzes`
  if (path !== route) return null
  const key = `${book}:quizzes`
  if (method === "PUT") {
    const version = (saved.get(key)?.version ?? 1) + 1
    saved.set(key, { doc: parse(body), version })
    return sleep(300).then(() => ({ version }))
  }
  if (method !== "GET") return null
  const kept = saved.get(key)
  if (kept) return Promise.resolve({ quizzes: kept.doc, version: kept.version, historyVersion: kept.version } as QuizzesResponse)
  return (api.getPages(book) as Promise<PageLike[]>).then((pages) => ({ quizzes: mockQuizzes(pages, mock.pagesPerQuiz ?? 3), version: 1, historyVersion: 1 }) as QuizzesResponse)
}

/** `easyReadMock`: GET /easy-read made up from the text catalog; PUT kept in this tab. */
export function easyReadIntercept(book: string, mock: EasyReadMock, path: string, method: string, body?: unknown): Promise<unknown> | null {
  const route = `/books/${book}/easy-read`
  if (path !== route) return null
  const key = `${book}:easy-read`
  if (method === "PUT") {
    const version = (saved.get(key)?.version ?? 1) + 1
    const doc = parse(body) as Omit<EasyReadResponse, "version">
    saved.set(key, { doc: { ...doc, version }, version })
    return sleep(300).then(() => ({ version }))
  }
  if (method !== "GET") return null
  const kept = saved.get(key)
  if (kept) return Promise.resolve(kept.doc)
  return Promise.all([api.getPages(book) as Promise<PageLike[]>, api.getTextCatalog(book)]).then(([pages, catalog]) => mockEasyRead(pages, catalog, mock))
}

/**
 * `glossaryKeep`: the book's real glossary, but saves (PUT) stay in this tab and later GETs return them, so the
 * glossary results can be clicked through (meaning, Undo, hide, remove) without writing to the book.
 */
export function glossaryIntercept(book: string, path: string, method: string, body?: unknown): Promise<unknown> | null {
  const route = `/books/${book}/glossary`
  if (path !== route) return null
  const key = `${book}:glossary`
  if (method === "PUT") {
    const version = (saved.get(key)?.version ?? 1) + 1
    const doc = parse(body) as Record<string, unknown>
    saved.set(key, { doc: { ...doc, version }, version })
    return sleep(300).then(() => ({ version, imageRequirementsChanged: false }))
  }
  if (method !== "GET") return null
  const kept = saved.get(key)
  return kept ? Promise.resolve(kept.doc) : null
}

export interface TocMock {
  /** Every Nth section starts a new part (level 1); the rest are level 2 (default 4). */
  partEvery?: number
}

/* eslint-disable lingui/no-unlocalized-strings -- made-up lab data, never shown outside the dev lab */
function mockToc(sections: readonly TocSection[], pages: readonly PageLike[], mock: TocMock): TocGenerationOutput {
  const every = mock.partEvery ?? 4
  const preview = new Map(pages.map((page) => [page.pageNumber, page.textPreview ?? ""]))
  const entries = sections.map((section, index) => {
    const named = section.title && section.title !== section.sectionId ? section.title : ""
    const words = firstWords(preview.get(section.pageNumber) ?? "", 4).replace(/…$/, "")
    return {
      id: `toc_mock_${index + 1}`,
      title: (named || words || `Part ${index + 1}`).toLocaleUpperCase(),
      sectionId: section.sectionId,
      href: section.href,
      chapterId: "",
      level: index % every === 0 ? 1 : 2,
    }
  })
  // One entry that opens nowhere, for "No page yet".
  entries.splice(Math.min(3, entries.length), 0, { id: "toc_mock_nopage", title: "GLOSSÁRIO", sectionId: "", href: "", chapterId: "", level: 2 })
  return { entries, pageCount: pages.length, generatedAt: new Date(0).toISOString(), version: 1 }
}
/* eslint-enable lingui/no-unlocalized-strings */

/** `tocMock`: GET /toc made up from the book's sections; PUT kept in this tab. */
export function tocIntercept(book: string, mock: TocMock, path: string, method: string, body?: unknown): Promise<unknown> | null {
  const route = `/books/${book}/toc`
  if (path !== route) return null
  const key = `${book}:toc`
  if (method === "PUT") {
    const version = (saved.get(key)?.version ?? 1) + 1
    const doc = parse(body) as Record<string, unknown>
    saved.set(key, { doc: { ...doc, version }, version })
    return sleep(300).then(() => ({ version }))
  }
  if (method !== "GET") return null
  const kept = saved.get(key)
  if (kept) return Promise.resolve(kept.doc)
  return Promise.all([api.getTocSections(book), api.getPages(book) as Promise<PageLike[]>]).then(([sections, pages]) => mockToc(sections, pages, mock))
}
