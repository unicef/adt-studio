import type { KeptSection } from "./useKeptSections"

export interface QuizGroup {
  /** 1-based quiz number. */
  number: number
  firstPage: number
  lastPage: number
  sections: KeptSection[]
}

/** Kept sections split into quizzes of `pagesPerQuiz` pages each (by page, not by section), in reading order. */
export function groupIntoQuizzes(sections: readonly KeptSection[], pagesPerQuiz: number): QuizGroup[] {
  const size = Math.max(1, Math.floor(pagesPerQuiz))
  const groups: QuizGroup[] = []
  const seenPages: string[] = []
  for (const section of sections) {
    if (seenPages[seenPages.length - 1] !== section.pageId) seenPages.push(section.pageId)
    const number = Math.floor((seenPages.length - 1) / size) + 1
    let group = groups[groups.length - 1]
    if (!group || group.number !== number) {
      group = { number, firstPage: section.pageNumber, lastPage: section.pageNumber, sections: [] }
      groups.push(group)
    }
    group.sections.push(section)
    group.lastPage = section.pageNumber
  }
  return groups
}

/** Whether a page number is inside an inclusive range. */
export function inRange(pageNumber: number, range: { from: number; to: number }): boolean {
  return pageNumber >= range.from && pageNumber <= range.to
}
