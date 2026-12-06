import { normalizeLocale } from "@adt/pipeline"
import { createBookStorage } from "@adt/storage"
import { QuizGenerationOutput, TextCatalogOutput } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"

import type { ReadAdtBundle } from "../bundle-reader.js"
import { planImportedCatalogStrings, type ImportedCompanionCheck } from "../catalog-strings.js"
import { recoverImportedQuizzes } from "../quiz.js"

/** The book's output languages other than its source, as the import names them. */
export function importedOutputLanguages(bundle: ReadAdtBundle): string[] {
  const sourceLanguage = normalizeLocale(bundle.manifest.languages.source)
  return [...new Set(
    bundle.manifest.languages.output
      .map((language) => normalizeLocale(language))
      .filter((language) => language !== sourceLanguage),
  )]
}

/** Each output language's translations the import keeps (SPEC-0031 D1): a
 * translation of text edited after export no longer matches its source, so it
 * is left out to show as missing and be translated again. */
export function importedTranslations(
  bundle: ReadAdtBundle,
  isCurrent: ImportedCompanionCheck,
  generatedAt: string,
): Array<{ language: string; archiveLanguage: string; catalog: TextCatalogOutput }> {
  return importedOutputLanguages(bundle).flatMap((language) => {
    const archiveLanguage = bundle.texts[language] ? language : language.replace("-", "_")
    const texts = bundle.texts[archiveLanguage]
    if (!texts) return []
    return [{
      language,
      archiveLanguage,
      catalog: TextCatalogOutput.parse({
        entries: Object.entries(texts)
          .filter(([id, text]) => isCurrent(archiveLanguage, id, text))
          .map(([id, text]) => ({ id, text })),
        generatedAt,
      }),
    }]
  })
}

/**
 * SPEC-0031 D7: on a projection upgrade, bring the source catalog, the
 * translations and the quizzes in line with the current import rules — but
 * only a node the import wrote and nobody changed since: its first version,
 * holding only text the archive itself carries. A node the user or a pipeline
 * run wrote or changed is left alone. Writes a new version only when the
 * content differs, so an up-to-date book gains no versions.
 */
export function refreshImportedCatalogs(
  label: string,
  booksDir: string,
  bundle: ReadAdtBundle,
  generatedAt: string,
): void {
  const plan = planImportedCatalogStrings(bundle)
  const storage = createBookStorage(label, booksDir)
  try {
    const catalogTexts = new Map(plan.catalog.entries.map((entry) => [entry.id, entry.text]))
    const refresh = (
      node: string,
      itemId: string,
      next: TextCatalogOutput,
      fromArchive: (id: string, text: string) => boolean,
    ) => {
      const row = storage.getLatestNodeData(node, itemId)
      if (!row || row.version !== 1) return
      const previous = TextCatalogOutput.shape.entries.safeParse((row.data as { entries?: unknown } | null)?.entries)
      if (!previous.success || !previous.data.every((entry) => fromArchive(entry.id, entry.text))) return
      if (canonicalJson(previous.data) === canonicalJson(next.entries)) return
      storage.putNodeData(node, itemId, next)
    }
    refresh("text-catalog", "book", { ...plan.catalog, generatedAt }, (id, text) => (
      text === plan.sourceTexts[id] || text === catalogTexts.get(id)
    ))
    for (const { language, archiveLanguage, catalog } of importedTranslations(bundle, plan.isCurrent, generatedAt)) {
      refresh("text-catalog-translation", language, catalog, (id, text) => text === bundle.texts[archiveLanguage]?.[id])
    }
    // D2: quizzes the import wrote gain the context label they carried.
    const quizzes = storage.getLatestNodeData("quiz-generation", "book")
    const stored = quizzes?.version === 1 ? QuizGenerationOutput.safeParse(quizzes.data) : null
    const recovered = new Map(recoverImportedQuizzes(bundle, plan.sourceTexts).quizzes
      .flatMap((quiz) => (quiz.quizId ? [[quiz.quizId, quiz] as const] : [])))
    // Only quizzes the import recovered: generated ones are not the archive's.
    const importWritten = stored?.success && stored.data.quizzes.every((quiz) => (
      quiz.quizId !== undefined && recovered.get(quiz.quizId)?.question === quiz.question
    ))
    if (stored?.success && importWritten) {
      const contexts = new Map([...recovered]
        .flatMap(([quizId, quiz]) => (quiz.context ? [[quizId, quiz.context] as const] : [])))
      const next = stored.data.quizzes.map((quiz) => {
        const context = quiz.quizId ? contexts.get(quiz.quizId) : undefined
        return context && quiz.context !== context ? { ...quiz, context } : quiz
      })
      if (next.some((quiz, index) => quiz !== stored.data.quizzes[index])) {
        storage.putNodeData("quiz-generation", "book", { ...stored.data, quizzes: next })
      }
    }
  } finally {
    storage.close()
  }
}
