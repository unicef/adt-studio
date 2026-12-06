import { adtTextFingerprint, easyReadEligibleDataIds, hasImportedQuizContextLabel, htmlDataIds, normalizeLocale, recoverImportedQuiz } from "@adt/pipeline"
import { TextCatalogOutput, type AdtImportNotKeptReason, type AdtImportNotKeptString } from "@adt/types"

import type { ReadAdtBundle } from "./bundle-reader.js"
import { createRecoveredCatalog, pageIdFromSection } from "./catalog.js"
import { EASY_READ_ID_SUFFIX } from "./easy-read.js"
import { sourceTextsWithEditedImageAlts } from "./image-alts.js"

/**
 * Whether an archived companion text may be adopted: a translation (any id in
 * another language), an Easy Read text (`<id>_easy_read` in the source
 * language) or a translation of an Easy Read text (SPEC-0031 D1).
 *
 * `archiveLanguage` is the language key as the archive spells it.
 */
export type ImportedCompanionCheck = (archiveLanguage: string, id: string, text: string) => boolean

type TextState = "unchanged" | "added" | "edited"

/**
 * SPEC-0031 D1: one currency rule for every companion, keyed on its base.
 *
 * A translation's base is the same id in the source language; an Easy Read
 * text's base is the source text `<id>`. A companion is current only while its
 * base is current too, so a translated Easy Read follows the source Easy Read,
 * which follows `<id>`. With the export's per-entry baseline
 * (`frozen.textFingerprints`), a companion is kept when its base is unchanged
 * since export or was added after it (it was written for this text, never for
 * an older version), or when the companion itself was edited or added after
 * export. Without the baseline every companion whose base exists is kept, as
 * before.
 *
 * `currentSourceText` returns the source text the book will hold for an id
 * after import (the recovered catalog), or undefined when it holds none.
 */
export function createImportedCompanionCheck(
  bundle: ReadAdtBundle,
  currentSourceText: (id: string) => string | undefined,
): ImportedCompanionCheck {
  const source = bundle.manifest.languages.source
  const baseline = bundle.manifest.frozen?.textFingerprints
  const state = (language: string, id: string, text: string): TextState => {
    const expected = baseline?.[language]?.[id]
    if (expected === undefined) return "added"
    return adtTextFingerprint(text) === expected ? "unchanged" : "edited"
  }
  const check = (language: string, id: string, text: string): boolean => {
    const isSource = language === source
    // A source text that is not a companion is the base itself.
    if (isSource && !id.endsWith(EASY_READ_ID_SUFFIX)) return currentSourceText(id) !== undefined
    const baseId = isSource ? id.slice(0, -EASY_READ_ID_SUFFIX.length) : id
    const baseText = currentSourceText(baseId)
    if (baseText === undefined) return false
    if (!check(source, baseId, baseText)) return false
    if (!baseline) return true
    return state(source, baseId, baseText) !== "edited" || state(language, id, text) !== "unchanged"
  }
  return check
}

const ANSWER_ID = /_ans_/

/** Ids a quiz page's question, answers and explanations use. */
function isQuizTextId(id: string, quizId: string): boolean {
  if (!id.startsWith(`${quizId}_`)) return false
  const rest = id.slice(quizId.length)
  return rest === "_que" || /^_o(?:\d+|_[a-f0-9-]{36})(?:_exp)?$/.test(rest)
}

/**
 * SPEC-0031 D3: which archived strings no Studio entity will own after
 * import, and why. A string is owned when the recovered pages carry it (text
 * or image), it is a glossary word or definition, a quiz's question, answer
 * or explanation, an activity answer (`_ans_`, #1049), or an Easy Read text
 * for an element Studio makes Easy Read for. Deleted content is not listed:
 * text of a recovered page that its HTML no longer carries, and companions of
 * text that has no place. Neither are stale companions (D1 drops them).
 */
function findNotKeptStrings(
  bundle: ReadAdtBundle,
  htmlIds: ReadonlySet<string>,
  isCurrent: ImportedCompanionCheck,
): {
  notKept: AdtImportNotKeptString[]
  easyReadIds: string[]
} {
  const source = bundle.manifest.languages.source
  const sourceTexts = bundle.texts[source] ?? {}
  const owned = new Set(htmlIds)
  for (const entry of Object.values(bundle.glossaries[source] ?? {})) {
    owned.add(entry.id)
    owned.add(`${entry.id}_def`)
  }
  const eligible = new Set<string>()
  const quizPageIds = new Map<string, string>()
  const quizIds = new Set<string>()
  const contentPageIds = new Set<string>()
  bundle.pages.forEach((page, index) => {
    const html = bundle.pageHtml[page.href]
    if (!html) return
    const pageId = pageIdFromSection(page.section_id, index)
    if (pageId === null) {
      quizIds.add(page.section_id)
      for (const id of htmlDataIds(html)) quizPageIds.set(id, page.section_id)
      // Only a quiz the import rebuilds keeps its texts; the rest are listed.
      if (!recoverImportedQuiz(html, page.section_id, sourceTexts)) return
      for (const id of Object.keys(sourceTexts)) {
        if (isQuizTextId(id, page.section_id)) owned.add(id)
      }
      // D2: the quiz keeps one context label, never a live region.
      if (hasImportedQuizContextLabel(html, page.section_id)) owned.add(`${page.section_id}_ctx`)
      return
    }
    contentPageIds.add(pageId)
    for (const id of easyReadEligibleDataIds(html)) eligible.add(id)
  })
  const onQuizPage = (id: string) => quizPageIds.has(id) || [...quizIds].some((quizId) => id.startsWith(`${quizId}_`))
  // Text of a content page whose element is gone was deleted with it.
  const deletedFromPage = (id: string) => [...contentPageIds].some((pageId) => id.startsWith(`${pageId}_`))
  const reasonFor = (id: string): AdtImportNotKeptReason | null => {
    if (owned.has(id) || ANSWER_ID.test(id)) return null
    if (id.endsWith(EASY_READ_ID_SUFFIX)) {
      const base = id.slice(0, -EASY_READ_ID_SUFFIX.length)
      // Easy Read of text that has no place goes with that text.
      if (!owned.has(base) || eligible.has(base)) return null
      const text = sourceTexts[id]
      // A stale companion is dropped by D1, not listed.
      return text !== undefined && !isCurrent(source, id, text) ? null : "easy-read-not-supported"
    }
    if (onQuizPage(id)) return "quiz-extra-text"
    if (deletedFromPage(id)) return null
    return "not-in-book"
  }
  const languages = new Map<string, string[]>()
  for (const [language, texts] of Object.entries(bundle.texts)) {
    for (const [id, text] of Object.entries(texts)) {
      if (!text.trim()) continue
      const list = languages.get(id) ?? []
      list.push(language)
      languages.set(id, list)
    }
  }
  const notKept: AdtImportNotKeptString[] = []
  for (const [id, list] of languages) {
    const reason = reasonFor(id)
    if (reason) notKept.push({ id, languages: [...new Set(list.map(normalizeLocale))].sort(), reason })
  }
  notKept.sort((a, b) => a.reason.localeCompare(b.reason) || a.id.localeCompare(b.id))
  const easyReadIds = Object.keys(sourceTexts).filter((id) => {
    if (!id.endsWith(EASY_READ_ID_SUFFIX) || !sourceTexts[id].trim()) return false
    const base = id.slice(0, -EASY_READ_ID_SUFFIX.length)
    return owned.has(base) && eligible.has(base)
  })
  return { notKept, easyReadIds }
}

/**
 * The source catalog an import stores and the companion rule it applies,
 * computed once from the archive. The preview and the seed both call this, so
 * they cannot disagree about what is kept.
 */
export function planImportedCatalogStrings(
  bundle: ReadAdtBundle,
  options: { onDuplicate?: "throw" | "keep-first" } = {},
): {
  catalog: TextCatalogOutput
  htmlEntryCount: number
  ignoredHtmlEntryCount: number
  imageCount: number
  captionedImageCount: number
  isCurrent: ImportedCompanionCheck
  /** The archive's source texts, with image alts edited after export applied. */
  sourceTexts: Record<string, string>
  /** Strings no Studio entity will own after import (D3). */
  notKept: AdtImportNotKeptString[]
  /** The archive's Easy Read texts for elements Studio makes Easy Read for. */
  easyReadIds: string[]
} {
  const archivedSourceTexts = bundle.texts[bundle.manifest.languages.source] ?? {}
  const sourceTexts = sourceTextsWithEditedImageAlts(bundle, archivedSourceTexts)
  const recovered = createRecoveredCatalog(
    sourceTexts,
    bundle.pages,
    bundle.pageHtml,
    bundle.sourceFormat === "legacy-studio-export",
    options,
  )
  const rawTexts = new Map(recovered.catalog.entries.map((entry) => [entry.id, entry.text]))
  const { notKept, easyReadIds } = findNotKeptStrings(
    bundle,
    recovered.htmlIds,
    createImportedCompanionCheck(bundle, (id) => rawTexts.get(id)),
  )
  const notKeptIds = new Set(notKept.map((entry) => entry.id))
  const recoveredTexts = new Map(recovered.catalog.entries
    .filter((entry) => !notKeptIds.has(entry.id))
    .map((entry) => [entry.id, entry.text]))
  const recoveredCheck = createImportedCompanionCheck(bundle, (id) => recoveredTexts.get(id))
  const source = bundle.manifest.languages.source
  // D5: the stored source catalog holds no string D3 lists, and only Easy
  // Read texts that are current.
  const entries = recovered.catalog.entries.filter((entry) => (
    !notKeptIds.has(entry.id)
    && (!entry.id.endsWith(EASY_READ_ID_SUFFIX) || recoveredCheck(source, entry.id, entry.text))
  ))
  const catalogTexts = new Map(entries.map((entry) => [entry.id, entry.text]))
  return {
    ...recovered,
    catalog: TextCatalogOutput.parse({ ...recovered.catalog, entries }),
    isCurrent: createImportedCompanionCheck(bundle, (id) => catalogTexts.get(id)),
    sourceTexts,
    notKept,
    easyReadIds,
  }
}
