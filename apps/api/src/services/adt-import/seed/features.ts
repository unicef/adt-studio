import { normalizeLocale } from "@adt/pipeline"
import { createBookStorage } from "@adt/storage"
import { ensureQuizIds, GlossaryOutput, QuizGenerationOutput, TocGenerationOutput, type ContentFrame } from "@adt/types"

import { readAdtBundle } from "../bundle-reader.js"
import { pageIdFromSection } from "../catalog.js"
import { recoverImportedQuizzes } from "../quiz.js"

/** The image id a glossary entry's picture is shipped as (`images/<id>.<ext>`),
 * when the archive carries that file. */
export function importedGlossaryImageId(
  bundle: ReturnType<typeof readAdtBundle>,
  files: Record<string, Uint8Array> | undefined,
  image: string | undefined,
): string | undefined {
  if (!image || !files?.[`${bundle.root}${image}`]) return undefined
  const match = /^images\/([a-zA-Z0-9][a-zA-Z0-9._-]*)\.(?:png|jpe?g|webp|gif|svg)$/i.exec(image)
  return match?.[1]
}

export function seedImportedFeatures(
  label: string,
  booksDir: string,
  bundle: ReturnType<typeof readAdtBundle>,
  generatedAt: string,
  files?: Record<string, Uint8Array>,
  /** Per page href, the `#content` framing to keep (SPEC-0032 D1). */
  contentFrames: ReadonlyMap<string, ContentFrame> = new Map(),
): void {
  const storage = createBookStorage(label, booksDir)
  try {
    if (bundle.toc.length > 0) {
      storage.putNodeData("toc-generation", "book", TocGenerationOutput.parse({
        entries: bundle.toc.map((entry, index) => ({
          id: `toc_${String(index + 1).padStart(3, "0")}`,
          title: entry.title,
          sectionId: entry.section_id,
          href: entry.href,
          chapterId: entry.chapter_id,
          level: entry.level ?? 1,
        })),
        pageCount: bundle.pages.filter((page, index) => (
          pageIdFromSection(page.section_id, index) !== null
        )).length,
        generatedAt,
      }))
      storage.markStepCompleted("toc-generation", "Recovered from exported ADT data")
    }

    const sourceGlossary = bundle.glossaries[bundle.manifest.languages.source]
      ?? bundle.glossaries[normalizeLocale(bundle.manifest.languages.source)]
    if (sourceGlossary && Object.keys(sourceGlossary).length > 0) {
      storage.putNodeData("glossary", "book", GlossaryOutput.parse({
        items: Object.values(sourceGlossary).map((entry) => {
          // The term's picture: registered as a book image by seedImportedImages.
          const imageId = importedGlossaryImageId(bundle, files, entry.image)
          return {
            id: entry.id,
            source: "manual" as const,
            word: entry.word,
            definition: entry.definition,
            variations: entry.variations,
            emojis: entry.emoji ? [entry.emoji] : [],
            ...(imageId ? { imageId } : {}),
          }
        }),
        pageCount: bundle.pages.filter((page, index) => (
          pageIdFromSection(page.section_id, index) !== null
        )).length,
        generatedAt,
      }))
      storage.markStepCompleted("glossary", "Recovered from exported ADT data")
    }

    const sourceTexts = bundle.texts[bundle.manifest.languages.source] ?? {}
    const { quizzes, declaredCount } = recoverImportedQuizzes(bundle, sourceTexts, contentFrames)
    // Seed only what is missing. A re-projection (see
    // `ensureImportedAdtProjectProjection`) must not replace quizzes the user
    // has edited in Studio since the import.
    if (quizzes.length > 0 && !storage.getLatestNodeData("quiz-generation", "book")) {
      storage.putNodeData("quiz-generation", "book", ensureQuizIds(QuizGenerationOutput.parse({
        generatedAt,
        language: normalizeLocale(bundle.manifest.languages.source),
        pagesPerQuiz: Math.max(...quizzes.map((quiz) => quiz.pageIds.length)),
        quizzes,
      })).output)
      // Only claim the step is done when every quiz in the archive came back.
      // A partial recovery still needs the user to regenerate the rest.
      if (quizzes.length === declaredCount) {
        storage.markStepCompleted("quiz-generation", "Recovered from exported ADT data")
      }
    }
  } finally {
    storage.close()
  }
}
