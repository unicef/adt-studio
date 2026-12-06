import { adtTextFingerprint } from "@adt/pipeline"
import { TextCatalogOutput } from "@adt/types"

import type { ReadAdtBundle } from "./bundle-reader.js"
import { createRecoveredCatalog } from "./catalog.js"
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
  const recoveredTexts = new Map(recovered.catalog.entries.map((entry) => [entry.id, entry.text]))
  const recoveredCheck = createImportedCompanionCheck(bundle, (id) => recoveredTexts.get(id))
  const source = bundle.manifest.languages.source
  // D5: the stored source catalog only holds Easy Read texts that are current.
  const entries = recovered.catalog.entries.filter((entry) => (
    !entry.id.endsWith(EASY_READ_ID_SUFFIX) || recoveredCheck(source, entry.id, entry.text)
  ))
  const catalogTexts = new Map(entries.map((entry) => [entry.id, entry.text]))
  return {
    ...recovered,
    catalog: TextCatalogOutput.parse({ ...recovered.catalog, entries }),
    isCurrent: createImportedCompanionCheck(bundle, (id) => catalogTexts.get(id)),
    sourceTexts,
  }
}
