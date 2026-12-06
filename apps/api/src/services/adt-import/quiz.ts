import { recoverImportedQuiz } from "@adt/pipeline"
import { QuizGenerationOutput, QuizId, type ContentFrame } from "@adt/types"

import { readAdtBundle, type ReadAdtBundle } from "./bundle-reader.js"
import { pageIdFromSection } from "./catalog.js"

/**
 * Rebuild every generated quiz the archive still carries enough data for.
 *
 * The quiz pages sit outside the storyboard (`pageIdFromSection` returns null
 * for them), so a quiz's placement is recovered from its position in the page
 * order: it belongs after the last content page preceding it, and covers the
 * content pages since the previous quiz. A quiz keeps its exported section id
 * as its `quizId`, because its catalog texts, translations and audio are keyed
 * by that id rather than by its position.
 */
export function recoverImportedQuizzes(
  bundle: ReturnType<typeof readAdtBundle>,
  sourceTexts: Record<string, string>,
  /** Per page href, the `#content` framing to keep (SPEC-0032 D1). */
  contentFrames: ReadonlyMap<string, ContentFrame> = new Map(),
): { quizzes: QuizGenerationOutput["quizzes"]; declaredCount: number } {
  const quizzes: QuizGenerationOutput["quizzes"] = []
  let declaredCount = 0
  let covered: string[] = []
  let lastContentPageId: string | null = null
  const usedIds = new Set<string>()

  bundle.pages.forEach((page, index) => {
    const pageId = pageIdFromSection(page.section_id, index)
    if (pageId) {
      if (pageId !== lastContentPageId) {
        covered.push(pageId)
        lastContentPageId = pageId
      }
      return
    }
    declaredCount++
    const recovered = recoverImportedQuiz(
      bundle.pageHtml[page.href] ?? "",
      page.section_id,
      sourceTexts,
    )
    // A quiz with no content pages before it has nothing to be "about"; the
    // stored entity requires an anchor, so leave it for regeneration.
    if (!recovered || !lastContentPageId) {
      covered = []
      return
    }
    const quizId = QuizId.safeParse(page.section_id).success && !usedIds.has(page.section_id)
      ? page.section_id
      : undefined
    if (quizId) usedIds.add(quizId)
    quizzes.push({
      ...(quizId ? { quizId } : {}),
      quizIndex: quizzes.length,
      afterPageId: lastContentPageId,
      pageIds: covered.length > 0 ? [...covered] : [lastContentPageId],
      question: recovered.question,
      options: recovered.options,
      answerIndex: recovered.answerIndex,
      reasoning: "Recovered from the exported ADT quiz page and its text catalog.",
      ...(contentFrames.has(page.href) ? { contentFrame: contentFrames.get(page.href) } : {}),
    })
    covered = []
  })

  return { quizzes, declaredCount }
}
