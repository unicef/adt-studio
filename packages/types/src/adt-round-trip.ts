import { z } from "zod"
import { BookLabel } from "./book.js"
import { AdtExportLineage } from "./project-identity.js"

export const ADT_ROUND_TRIP_FORMAT_VERSION = 1 as const
export const ADT_EDITING_CONTRACT_VERSION = 2 as const
export const ADT_EDITING_CONTRACT_MIN_VERSION = 1 as const

const Sha256 = z.string().regex(/^[a-f0-9]{64}$/, "Expected a lowercase SHA-256 digest")
/** Truncated SHA-256 of one exported text (see `adtTextFingerprint`). */
const TextFingerprint = z.string().regex(/^[a-f0-9]{16}$/, "Expected a 16-character text fingerprint")
const LocaleCode = z.string().trim().min(2).max(35).regex(
  /^[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*$/,
  "Expected a locale code such as en, pt-BR, or sr-Latn",
)
const EntityVersion = z.number().int().positive()

export const AdtActivitySectionType = z.string().regex(
  /^activity_[a-z0-9]+(?:_[a-z0-9]+)*$/,
  "Expected an activity section type such as activity_multiple_choice",
)
export type AdtActivitySectionType = z.infer<typeof AdtActivitySectionType>

/** Stable activity declaration emitted by ADT Studio during packaging. */
export const AdtActivityDeclaration = z.object({
  sectionId: z.string().min(1),
  href: z.string().min(1),
  type: AdtActivitySectionType,
}).strict()
export type AdtActivityDeclaration = z.infer<typeof AdtActivityDeclaration>

/** Explicit negative classification for interactive content that is not a
 * learning activity. This prevents heuristic import review from asking again. */
export const AdtNonActivityDeclaration = z.object({
  sectionId: z.string().min(1),
  href: z.string().min(1),
}).strict()
export type AdtNonActivityDeclaration = z.infer<typeof AdtNonActivityDeclaration>

/** User classification supplied when imported HTML is ambiguous. A null type
 * explicitly confirms that the section is not an activity. */
export const AdtActivityImportDecision = z.object({
  sectionId: z.string().min(1),
  type: AdtActivitySectionType.nullable(),
}).strict()
export type AdtActivityImportDecision = z.infer<typeof AdtActivityImportDecision>

/** Runtime projection written to `content/toc.json`.
 *
 * Accepts everything Studio's own table of contents (`TocEntry`) accepts and
 * the packager writes unchanged: a TOC-editor "New Entry" with no target yet
 * (empty section_id, href and chapter_id), an entry whose target page was
 * pruned (empty href), and several entries for one section (a section with
 * more than one heading). */
export const AdtBundleTocEntry = z.object({
  section_id: z.string(),
  href: z.string(),
  title: z.string(),
  chapter_id: z.string(),
  // Heading-derived fallback TOCs predate levels and intentionally omit it.
  // Same h1–h6 range Studio's own table of contents accepts (`TocEntry`).
  level: z.number().int().min(1).max(6).optional(),
}).strict()
export type AdtBundleTocEntry = z.infer<typeof AdtBundleTocEntry>

export const AdtBundleToc = z.array(AdtBundleTocEntry)
export type AdtBundleToc = z.infer<typeof AdtBundleToc>

/** Runtime projection written to each locale's `glossary.json`. */
export const AdtBundleGlossaryEntry = z.object({
  word: z.string().trim().min(1),
  definition: z.string(),
  variations: z.array(z.string()),
  emoji: z.string(),
  id: z.string().min(1),
  image: z.string().min(1).optional(),
  video: z.string().min(1).optional(),
}).strict()
export type AdtBundleGlossaryEntry = z.infer<typeof AdtBundleGlossaryEntry>

export const AdtBundleGlossary = z
  .record(z.string(), AdtBundleGlossaryEntry)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>()
    for (const entry of Object.values(entries)) {
      if (seen.has(entry.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate glossary id: ${entry.id}`,
        })
      }
      seen.add(entry.id)
    }
  })
export type AdtBundleGlossary = z.infer<typeof AdtBundleGlossary>

/** Runtime projection written to each locale's `texts.json`. */
export const AdtBundleTexts = z.record(z.string().min(1), z.string())
export type AdtBundleTexts = z.infer<typeof AdtBundleTexts>

/**
 * Versioned merge metadata shipped in `adt/manifest.json`.
 *
 * `textCatalog.version` is the latest saved text-catalog version when the
 * export ran (null when none was saved; exporting never saves one), and
 * `textCatalog.idFingerprint` covers the ids of the catalog that was exported. The
 * separate `translatableText.idFingerprint` also includes Easy Read ids,
 * because those are emitted into texts.json and translated by the pipeline
 * even though they live in their own entity.
 */
export const AdtRoundTripManifest = z.object({
  formatVersion: z.literal(ADT_ROUND_TRIP_FORMAT_VERSION),
  // Optional at the schema layer so older manifests can still be read and
  // diagnosed. Project import compatibility requires this contract and
  // rejects both missing and unsupported versions.
  editingContract: z.object({
    version: z.number().int().positive(),
    pageOrder: z.array(z.object({
      sectionId: z.string().min(1),
      href: z.string().min(1),
    }).strict()).optional(),
    pageDataIds: z.record(z.string().min(1), z.array(z.string().min(1))).optional(),
    /** Added in editing contract v2. Optional so v1 exports remain importable. */
    activities: z.array(AdtActivityDeclaration).optional(),
    /** Deliberately interactive non-activities confirmed by a human or agent. */
    nonActivities: z.array(AdtNonActivityDeclaration).optional(),
  }).strict().optional(),
  book: z.object({
    label: BookLabel,
    // Optional for backwards compatibility with v1 bundles created before
    // standalone bundle editing shipped. Readers fall back to index.html.
    title: z.string().trim().min(1).optional(),
  }).strict(),
  // Optional so exports produced before project lineage shipped remain
  // importable through structural matching.
  lineage: AdtExportLineage.optional(),
  languages: z.object({
    source: LocaleCode,
    output: z.array(LocaleCode).min(1),
  }).strict(),
  baselines: z.object({
    glossary: EntityVersion.nullable(),
    tocGeneration: EntityVersion.nullable(),
    textCatalogTranslations: z.record(LocaleCode, EntityVersion),
  }).strict(),
  textCatalog: z.object({
    version: EntityVersion.nullable(),
    idFingerprint: Sha256,
  }).strict(),
  translatableText: z.object({
    idFingerprint: Sha256,
  }).strict(),
  frozen: z.object({
    // Some exports intentionally contain translated locales only.
    sourceTextsFingerprint: Sha256.optional(),
    pageHtmlFingerprints: z.record(z.string().min(1), Sha256),
    /**
     * Per archive locale, a fingerprint of every text id's exported
     * `texts.json` value. Import compares each entry with this baseline to
     * decide whether the archived narration still describes it, so one edited
     * paragraph never invalidates the rest of the book's audio. Optional:
     * exports made before it shipped fall back to a coarser rule.
     */
    textFingerprints: z.record(LocaleCode, z.record(z.string().min(1), TextFingerprint)).optional(),
    /**
     * Per image id, a fingerprint of the `alt` the exported HTML carries. The
     * HTML alt may legitimately differ from the catalog description, so this
     * is the only way to tell an alt edited after export from an untouched one.
     * Optional: older exports have none and keep the catalog description.
     */
    imageAltFingerprints: z.record(z.string().min(1), TextFingerprint).optional(),
  }).strict().optional(),
}).strict().superRefine((manifest, ctx) => {
  const output = new Set(manifest.languages.output)
  if (output.size !== manifest.languages.output.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["languages", "output"],
      message: "Output languages must be unique",
    })
  }
  const contract = manifest.editingContract
  const pageOrder = contract?.pageOrder ?? []
  const pageBySection = new Map<string, string>()
  const pageHrefs = new Set<string>()
  for (let index = 0; index < pageOrder.length; index++) {
    const page = pageOrder[index]
    if (pageBySection.has(page.sectionId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["editingContract", "pageOrder", index, "sectionId"],
        message: `Duplicate page section id: ${page.sectionId}`,
      })
    }
    if (pageHrefs.has(page.href)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["editingContract", "pageOrder", index, "href"],
        message: `Duplicate page href: ${page.href}`,
      })
    }
    pageBySection.set(page.sectionId, page.href)
    pageHrefs.add(page.href)
  }

  const classifiedSections = new Map<string, "activity" | "non-activity">()
  const classifications = [
    ...(contract?.activities ?? []).map((entry, index) => ({
      entry,
      index,
      key: "activities" as const,
      classification: "activity" as const,
    })),
    ...(contract?.nonActivities ?? []).map((entry, index) => ({
      entry,
      index,
      key: "nonActivities" as const,
      classification: "non-activity" as const,
    })),
  ]
  for (const { entry, index, key, classification } of classifications) {
    const existing = classifiedSections.get(entry.sectionId)
    if (existing) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["editingContract", key, index, "sectionId"],
        message: existing === classification
          ? `Duplicate ${classification} section id: ${entry.sectionId}`
          : `Section cannot be both an activity and a non-activity: ${entry.sectionId}`,
      })
    }
    classifiedSections.set(entry.sectionId, classification)
    if (pageOrder.length > 0 && pageBySection.get(entry.sectionId) !== entry.href) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["editingContract", key, index, "href"],
        message: `Classification does not match pageOrder: ${entry.sectionId}`,
      })
    }
  }
})
export type AdtRoundTripManifest = z.infer<typeof AdtRoundTripManifest>

// ---------------------------------------------------------------------------
// Import preview payload
//
// The wire contract for `POST /books/preview-import` when the archive is an
// exported ADT bundle. Defined here so the API response and the Studio client
// derive from one schema instead of maintaining parallel hand-written unions.
// ---------------------------------------------------------------------------

export const AdtImportCompatibilityIssueCode = z.enum([
  "missing-editing-contract",
  "unsupported-editing-contract",
  "nested-page",
  "unexpected-bundle-entry",
  "unlisted-root-page",
  "changed-page-structure",
  "interleaved-reading-order",
  "missing-content-root",
  "multiple-content-roots",
  "missing-section",
  "multiple-sections",
  "missing-section-type",
  "missing-data-id",
  "duplicate-data-id",
  "cross-page-duplicate-data-id",
  "image-missing-data-id",
  "remote-asset",
  "unsafe-asset",
  "unsupported-stylesheet",
  "unsupported-script",
  "unsupported-asset-location",
  "missing-asset",
])
export type AdtImportCompatibilityIssueCode = z.infer<typeof AdtImportCompatibilityIssueCode>

export const AdtImportCompatibilityIssue = z.object({
  code: AdtImportCompatibilityIssueCode,
  pageHref: z.string(),
  detail: z.string().optional(),
})
export type AdtImportCompatibilityIssue = z.infer<typeof AdtImportCompatibilityIssue>

export const AdtImportCompatibility = z.object({
  supported: z.boolean(),
  issues: z.array(AdtImportCompatibilityIssue),
  /** Issues left out of a capped report. */
  omittedIssueCount: z.number().int().positive().optional(),
  /** How many issues of each type were found, including those left out of
   * `issues`, which carries only a few examples of each type. */
  issueCounts: z.record(AdtImportCompatibilityIssueCode, z.number().int().positive()).optional(),
})
export type AdtImportCompatibility = z.infer<typeof AdtImportCompatibility>

export const AdtActivityReviewReason = z.enum([
  "missing-declaration",
  "missing-marker",
  "type-mismatch",
  "interactive-unmarked",
  "invalid-structure",
  "missing-page",
])
export type AdtActivityReviewReason = z.infer<typeof AdtActivityReviewReason>

export const AdtImportedActivityReviewItem = z.object({
  sectionId: z.string(),
  href: z.string(),
  declaredType: z.string().nullable(),
  detectedType: z.string().nullable(),
  suggestedType: z.string(),
  kind: z.enum(["quiz", "known", "custom", "candidate"]),
  status: z.enum(["confirmed", "needs-review"]),
  supportsStudioEditing: z.boolean(),
  reasons: z.array(AdtActivityReviewReason),
  signals: z.array(z.string()),
  validationErrors: z.array(z.string()),
  /** The rule id behind each entry of `validationErrors`, in the same order.
   * Optional: previews from before #1155 don't carry it. */
  failedChecks: z.array(z.string()).optional(),
  textPreview: z.string(),
  previewHtml: z.string(),
  /** Controls a learner can use on the page, by kind. Absent from older previews. */
  controls: z.array(z.object({
    kind: z.enum(["text-field", "text-area", "button", "checkbox", "radio", "select", "draggable"]),
    count: z.number().int(),
  })).optional(),
  /** The page's first heading. Absent from older previews. */
  heading: z.string().nullable().optional(),
})
export type AdtImportedActivityReviewItem = z.infer<typeof AdtImportedActivityReviewItem>

export const AdtImportedActivityReview = z.object({
  inventoryVersion: z.number().nullable(),
  items: z.array(AdtImportedActivityReviewItem),
  needsReviewCount: z.number(),
  quizCount: z.number(),
  activityCount: z.number(),
  typeOptions: z.array(z.string()),
})
export type AdtImportedActivityReview = z.infer<typeof AdtImportedActivityReview>

export const AdtAgentGuideFileState = z.object({
  present: z.boolean(),
  version: z.number().nullable(),
  current: z.boolean(),
})
export type AdtAgentGuideFileState = z.infer<typeof AdtAgentGuideFileState>

export const AdtAgentGuideReview = z.object({
  status: z.enum(["current", "partial", "outdated", "missing"]),
  currentVersion: z.number(),
  files: z.object({
    agentsMd: AdtAgentGuideFileState,
    claudeMd: AdtAgentGuideFileState,
  }),
  currentGuide: z.string(),
  repairPrompt: z.string(),
  activityPrompt: z.string().nullable(),
})
export type AdtAgentGuideReview = z.infer<typeof AdtAgentGuideReview>

/** "partial": some of the archive's output is kept and the rest is made again,
 * e.g. narration for text edited after export. */
export const AdtImportFeatureRecovery = z.enum(["recovered", "partial", "needs-regeneration"])
export type AdtImportFeatureRecovery = z.infer<typeof AdtImportFeatureRecovery>

/**
 * Why an imported string has no place in the book (SPEC-0031 D3):
 * - `easy-read-not-supported`: Easy Read for an element Studio makes none for
 *   (quiz text, headings, images, activity items);
 * - `quiz-extra-text`: text on a quiz page other than its question, answers,
 *   explanations and context label;
 * - `not-in-book`: any other catalog key, such as reader wording.
 */
export const AdtImportNotKeptReason = z.enum(["easy-read-not-supported", "quiz-extra-text", "not-in-book"])
export type AdtImportNotKeptReason = z.infer<typeof AdtImportNotKeptReason>

/** A string in an imported archive that the import does not keep. */
export const AdtImportNotKeptString = z.object({
  id: z.string(),
  /** The archive languages that have text for it. */
  languages: z.array(z.string()),
  reason: AdtImportNotKeptReason,
})
export type AdtImportNotKeptString = z.infer<typeof AdtImportNotKeptString>

export const AdtBundleImportPreview = z.object({
  isAdtBundle: z.literal(true),
  legacyRecovery: z.boolean(),
  label: z.string(),
  title: z.string(),
  coverBase64: z.string().nullable(),
  sourceLanguage: z.string(),
  outputLanguages: z.array(z.string()),
  runtimeFeatures: z.record(z.string(), z.boolean()),
  pageCount: z.number(),
  imageCount: z.number(),
  captionedImageCount: z.number(),
  glossaryEntryCount: z.number(),
  tocEntryCount: z.number(),
  translationLanguageCount: z.number(),
  contentChanged: z.boolean(),
  exportComparisonStatus: z.enum(["unchanged", "changed", "unavailable"]),
  /** The font the imported reflowable book will use: the one the export
   * declared (`detected`), or the default when it declared none. Absent for a
   * fixed-layout book, whose fonts are set per element. */
  bookFont: z.object({ family: z.string(), detected: z.boolean() }).optional(),
  activityReview: AdtImportedActivityReview,
  compatibility: AdtImportCompatibility,
  /** Per-feature outcome of this import, keyed by pipeline stage slug. Features
   * the archive does not have at all are absent from the map. */
  featureRecovery: z.record(z.string(), AdtImportFeatureRecovery),
  /** Strings the import does not keep, and why (SPEC-0031 D3). */
  notKept: z.array(AdtImportNotKeptString),
  agentGuide: AdtAgentGuideReview,
})
export type AdtBundleImportPreview = z.infer<typeof AdtBundleImportPreview>

/** What `POST /books/preview-import` can still tell about an ADT export it
 * could not read, sent as `details` beside the 400 `error`. The screen shows
 * the book with its repair request; the import itself stays refused. Every
 * field is null when that part of the archive could not be read. */
export const AdtImportUnreadableDetails = z.object({
  title: z.string().nullable(),
  coverBase64: z.string().nullable(),
  pageCount: z.number().int().nullable(),
  imageCount: z.number().int().nullable(),
  tocEntryCount: z.number().int().nullable(),
  sourceLanguage: z.string().nullable(),
  outputLanguages: z.array(z.string()).nullable(),
})
export type AdtImportUnreadableDetails = z.infer<typeof AdtImportUnreadableDetails>
