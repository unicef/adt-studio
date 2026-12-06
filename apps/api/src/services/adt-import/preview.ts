import { detectBundleReflowableFont, normalizeLocale, readAdtAgentGuideTemplate } from "@adt/pipeline"
import { REFLOWABLE_FONTS, resolveReflowableFont, type AdtBundleImportPreview, type AdtImportFeatureRecovery } from "@adt/types"

import { editedContentFramePages } from "./content-frames.js"
import { extractAdtBundleArchiveFiles, readAdtBundle, type ReadAdtBundle } from "./bundle-reader.js"
import { analyzeImportedActivities } from "./activity-reconciliation.js"
import { collectAdtImportIssues, summarizeAdtImportIssues } from "./compatibility.js"
import {
  compareWithExportBaseline,
  createRecoveredCatalog,
  hasSourceChanges,
  recoveredPageCount,
} from "./catalog.js"
import { previewCoverDataUri } from "./preview-cover.js"
import { EASY_READ_ID_SUFFIX, recoverableEasyReadIds } from "./easy-read.js"
import { AdtImportError } from "./error.js"
import { sourceTextsWithEditedImageAlts } from "./image-alts.js"
import { createAdtImportRepairGuide } from "./repair-guide.js"
import { recoverImportedQuizzes } from "./quiz.js"
import { recoverImportedSignLanguageVideos } from "./sign-language.js"
import { currentImportedNarration, importedSourceTextIsCurrent, importedTextWasEdited, recoverImportedAudio } from "./speech.js"

/**
 * How each pipeline feature will actually come out of this archive.
 *
 * The archive's `assets/config.json` says which features its *runtime* had
 * switched on, which is not the same question as whether the importer can
 * rebuild them as pipeline entities. Easy Read lives in `texts.json` as
 * `<id>_easy_read` companions and sign language as `videos.json` plus the video
 * files, so both are judged on what the archive actually carries; the runtime
 * flag alone only earns a "needs-regeneration" entry. Reporting a flag as
 * "included" promised the user something `packageAdtWeb` then switched off on
 * the way back out. Quizzes look baked-in but rebuild cleanly, so they too are
 * judged on whether the rebuild actually succeeded rather than on the flag.
 *
 * `recovered` means an entity is seeded and the feature works after import.
 * `needs-regeneration` means the source publication had it, but it has to be
 * generated again in Studio. Anything absent from the archive is simply
 * available to generate, and is not listed here.
 */
export function planImportedFeatureRecovery(
  bundle: ReturnType<typeof readAdtBundle>,
  counts: {
    captionedImageCount: number
    glossaryEntryCount: number
    tocEntryCount: number
    translationLanguageCount: number
    /** Translated entries in the archive, and how many still match their source. */
    translation?: { kept: number; total: number }
    quizCount: number
    declaredQuizCount: number
    recoverableQuizCount: number
    /** Narrated entries in the archive, and how many are still current. */
    speech: { kept: number; total: number }
    easyReadEntryCount: number
    /** Easy Read entries whose source text is still what was exported. */
    easyReadKeptCount?: number
    signLanguageVideoCount: number
  },
): Record<string, AdtImportFeatureRecovery> {
  const plan: Record<string, AdtImportFeatureRecovery> = {}
  if (recoveredPageCount(bundle.pages) > 0) plan.storyboard = "recovered"
  if (counts.captionedImageCount > 0) plan.captions = "recovered"
  if (counts.glossaryEntryCount > 0) plan.glossary = "recovered"
  if (counts.tocEntryCount > 0) plan.toc = "recovered"
  if (counts.translationLanguageCount > 0) {
    // Translations of text edited after export are made again.
    const { kept, total } = counts.translation ?? { kept: 1, total: 1 }
    plan.translate = kept === 0 && total > 0 ? "needs-regeneration" : kept < total ? "partial" : "recovered"
  }
  if (bundle.runtimeFeatures.readAloud) {
    const { kept, total } = counts.speech
    // Narration for text edited after export is withheld and made again, so
    // keeping some but not all of it is a partial recovery, not a full one.
    plan.speech = kept === 0 ? "needs-regeneration" : kept < total ? "partial" : "recovered"
  }
  // A generated quiz keeps its text in the shared catalog and its answer key in
  // the quiz page, so it rebuilds into a real entity. Only a quiz missing either
  // half has to be made again.
  // `quizCount` counts pages the activity review reads as a quiz; the recovery
  // only sees generated `qz*` pages. Judge against whichever population is
  // larger so a hand-authored quiz can't be silently reported as recovered, and
  // an undetected generated one can't be reported as absent.
  const quizzesInArchive = Math.max(counts.quizCount, counts.declaredQuizCount)
  if (quizzesInArchive > 0) {
    plan.quizzes = counts.recoverableQuizCount >= quizzesInArchive
      ? "recovered"
      : "needs-regeneration"
  }
  const easyReadKept = counts.easyReadKeptCount ?? counts.easyReadEntryCount
  if (counts.easyReadEntryCount > 0 && easyReadKept === 0) plan["easy-read"] = "needs-regeneration"
  else if (counts.easyReadEntryCount > 0) {
    plan["easy-read"] = easyReadKept < counts.easyReadEntryCount ? "partial" : "recovered"
  }
  else if (bundle.runtimeFeatures.easyRead) plan["easy-read"] = "needs-regeneration"
  if (counts.signLanguageVideoCount > 0) plan["sign-language"] = "recovered"
  else if (bundle.runtimeFeatures.signLanguage) plan["sign-language"] = "needs-regeneration"
  return plan
}

/** How many archived translations the import keeps: the rule
 * `seedImportedAdtProject` applies (source text unchanged since export). */
function translationRecovery(
  bundle: ReadAdtBundle,
  outputLanguages: readonly string[],
  catalogEntries: ReadonlyArray<{ id: string; text: string }>,
): { kept: number; total: number } {
  const catalogTexts = new Map(catalogEntries.map((entry) => [entry.id, entry.text]))
  const sourceIsCurrent = importedSourceTextIsCurrent(bundle)
  const wasEdited = importedTextWasEdited(bundle)
  let kept = 0
  let total = 0
  for (const language of outputLanguages) {
    const archiveLanguage = bundle.texts[language] ? language : language.replace("-", "_")
    const texts = bundle.texts[archiveLanguage] ?? {}
    for (const [id, text] of Object.entries(texts)) {
      const sourceText = catalogTexts.get(id)
      if (sourceText === undefined) continue
      total++
      if (sourceIsCurrent(id, sourceText) || wasEdited(archiveLanguage, id, text)) kept++
    }
  }
  return { kept, total }
}

/** How much of the archive's narration the importer can adopt: the same
 * per-entry rule `seedImportedSpeech` applies, counted against every audio
 * file the archive carries. */
function speechRecovery(
  bundle: ReadAdtBundle,
  files: Record<string, Uint8Array>,
  catalogEntries: ReadonlyArray<{ id: string; text: string }>,
): { kept: number; total: number } {
  const count = (languages: ReturnType<typeof recoverImportedAudio>) => languages
    .reduce((sum, language) => sum + language.entries.length, 0)
  return {
    kept: count(recoverImportedAudio(bundle, files, currentImportedNarration(bundle, files, catalogEntries))),
    total: count(recoverImportedAudio(bundle, files, () => true)),
  }
}

export function previewAdtRecoveryImport(
  zipBuffer: Buffer,
  agentGuideTemplate?: string,
  /** The uploaded file's name, so the repair request can name its output. */
  archiveName?: string,
): AdtBundleImportPreview {
  const bundle = readAdtBundle(zipBuffer, { includePreviewImages: true })
  if (bundle.pages.length === 0 || Object.keys(bundle.pageHtml).length === 0) {
    throw new AdtImportError("The ADT bundle does not contain recoverable book pages")
  }
  // Expanded once and shared: compatibility and speech recovery both need every
  // archive entry, and this runs on an archive up to the compressed size limit.
  const files = extractAdtBundleArchiveFiles(zipBuffer)

  const sourceLanguage = normalizeLocale(bundle.manifest.languages.source)
  const sourceTexts = bundle.texts[bundle.manifest.languages.source]
  if (!sourceTexts) {
    throw new AdtImportError("The ADT bundle does not contain its source text catalog")
  }
  const { catalog, imageCount, captionedImageCount } = createRecoveredCatalog(
    sourceTextsWithEditedImageAlts(bundle, sourceTexts),
    bundle.pages,
    bundle.pageHtml,
    bundle.sourceFormat === "legacy-studio-export",
    // Repeated ids are listed by the compatibility report below, which blocks
    // the import; the preview keeps the first copy so it can still be shown.
    { onDuplicate: "keep-first" },
  )
  const outputLanguages = [...new Set(
    bundle.manifest.languages.output
      .map((language) => normalizeLocale(language))
      .filter((language) => language !== sourceLanguage),
  )]
  const activityReview = analyzeImportedActivities(bundle, { includePreviews: true })
  // Collected once: the review gets a few examples of each problem type, the
  // repair request every affected file.
  const allIssues = collectAdtImportIssues(bundle, files)
  const compatibility = summarizeAdtImportIssues(allIssues)
  const template = agentGuideTemplate ?? readAdtAgentGuideTemplate()
  if (template === null) {
    throw new AdtImportError("ADT Studio repair guide is unavailable")
  }

  const recoveredQuizzes = recoverImportedQuizzes(bundle, sourceTexts)
  const glossaryEntryCount = Object.keys(
    bundle.glossaries[bundle.manifest.languages.source] ?? {},
  ).length
  const translationLanguageCount = outputLanguages.filter((language) => (
    bundle.texts[language] || bundle.texts[language.replace("-", "_")]
  )).length
  const contentChanged = hasSourceChanges(bundle, catalog, sourceTexts)
  const catalogTexts = new Map(catalog.entries.map((entry) => [entry.id, entry.text]))
  const sourceIsCurrent = importedSourceTextIsCurrent(bundle)
  const easyReadIds = recoverableEasyReadIds(sourceTexts, new Set(catalogTexts.keys()))

  return {
    isAdtBundle: true,
    legacyRecovery: bundle.sourceFormat === "legacy-studio-export",
    label: bundle.manifest.book.label,
    title: bundle.title,
    coverBase64: previewCoverDataUri(bundle.cover),
    sourceLanguage,
    outputLanguages,
    runtimeFeatures: bundle.runtimeFeatures,
    pageCount: recoveredPageCount(bundle.pages),
    imageCount,
    captionedImageCount,
    glossaryEntryCount,
    tocEntryCount: bundle.toc.length,
    translationLanguageCount,
    contentChanged,
    exportComparisonStatus: compareWithExportBaseline(bundle),
    ...(bundle.presentation.fixedLayout ? {} : { bookFont: previewBookFont(bundle) }),
    activityReview,
    editedLayoutPages: editedContentFramePages(bundle),
    compatibility,
    featureRecovery: planImportedFeatureRecovery(bundle, {
      captionedImageCount,
      glossaryEntryCount,
      tocEntryCount: bundle.toc.length,
      translationLanguageCount,
      quizCount: activityReview.quizCount,
      declaredQuizCount: recoveredQuizzes.declaredCount,
      recoverableQuizCount: recoveredQuizzes.quizzes.length,
      speech: speechRecovery(bundle, files, catalog.entries),
      translation: translationRecovery(bundle, outputLanguages, catalog.entries),
      easyReadEntryCount: easyReadIds.length,
      easyReadKeptCount: easyReadIds.filter((id) => {
        const sourceId = id.slice(0, -EASY_READ_ID_SUFFIX.length)
        const sourceText = catalogTexts.get(sourceId)
        return sourceText !== undefined && (
          sourceIsCurrent(sourceId, sourceText)
          || importedTextWasEdited(bundle)(bundle.manifest.languages.source, id, sourceTexts[id] ?? "")
        )
      }).length,
      signLanguageVideoCount: recoverImportedSignLanguageVideos(bundle, files).length,
    }),
    agentGuide: createAdtImportRepairGuide(bundle, compatibility, template, activityReview, archiveName, allIssues),
  }
}

/** The font the import will write for this book: the same detection the seed
 * runs, or the default font when the export declared none (#1158). */
function previewBookFont(bundle: ReadAdtBundle): { family: string; detected: boolean } {
  const id = detectBundleReflowableFont(Object.values(bundle.pageHtml), bundle.fontsCss)
  const declared = id ? REFLOWABLE_FONTS.find((font) => font.id === id) : undefined
  if (declared) return { family: declared.family, detected: true }
  // What `auto` resolves to for an imported book, which has no font profile.
  return { family: resolveReflowableFont("auto", null).family, detected: false }
}
