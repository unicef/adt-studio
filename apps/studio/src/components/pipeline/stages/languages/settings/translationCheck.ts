import { DEFAULT_TRANSLATION_EVALUATION_JUDGE_MODEL } from "@adt/types"

/*
 * The translation check (`translation_evaluation` in the book config): its defaults, the
 * draft the settings dialog edits, and how that draft loads from and saves to the config.
 */

export type TranslationEvaluationIssueType =
  | "meaning"
  | "fluency"
  | "terminology"
  | "omission-or-addition"
  | "formatting"
  | "context"
  | "other"
export type TranslationEvaluationSeverity = "low" | "medium" | "high"
export type TranslationReviewStrictness = "lenient" | "balanced" | "strict"
export type TranslationReviewStyle = "light" | "standard" | "detailed" | "custom"

export const DEFAULT_TRANSLATION_EVALUATION_MAX_RETRIES = 3
export const DEFAULT_TRANSLATION_EVALUATION_TEMPERATURE = 0
export const DEFAULT_TRANSLATION_EVALUATION_SEVERITY_THRESHOLD: TranslationEvaluationSeverity = "medium"
// eslint-disable-next-line lingui/no-unlocalized-strings -- LLM judge prompt instructions, not interface copy.
export const DEFAULT_TRANSLATION_EVALUATION_JUDGE_INSTRUCTIONS = `
Review the translated text-catalog entries against the source entries.

Use the full page context and book metadata when judging each entry.
Decide whether each translation is acceptable overall.
Use these criteria:
- preserve meaning faithfully
- sound fluent and natural in the target language
- keep important terminology correct and consistent
- avoid important omissions or unsupported additions
- preserve meaningful formatting markers and placeholders when they affect meaning

Return a concise rationale for entries that need attention.
When an entry needs attention, return suggested_text only when a clear correction is possible.
Suggested text must be a complete replacement translation, not a partial edit.
Suggested text must preserve every source meaning unit, including roles, names, numbers, actions, quoted text, and important modifiers.
For terminology-only issues, make the smallest possible edit that fixes the terminology while preserving the rest of the translation.
Treat existing translations on the page as local terminology memory. Repeated source roles, names, objects, and domain terms should keep the same target-language term unless user guidance says otherwise.
For terminology-only fixes, preserve the current translation's structure, role order, punctuation, and wording as much as possible.
Do not fix one issue by omitting, weakening, or changing another part of the source meaning.
Only return suggested_text if you would mark that suggested replacement acceptable under the same review criteria.
`.trim()

export const TRANSLATION_REVIEW_ISSUE_TYPES: TranslationEvaluationIssueType[] = [
  "meaning",
  "fluency",
  "terminology",
  "omission-or-addition",
  "formatting",
  "context",
  "other",
]

/** The issue types the user can switch. "other" is always checked (it is added on save). */
export const VISIBLE_TRANSLATION_REVIEW_ISSUE_TYPES: TranslationEvaluationIssueType[] =
  TRANSLATION_REVIEW_ISSUE_TYPES.filter((issueType) => issueType !== "other")
const DEFAULT_TRANSLATION_EVALUATION_ISSUE_TYPES = TRANSLATION_REVIEW_ISSUE_TYPES
export const TRANSLATION_REVIEW_SEVERITIES: TranslationEvaluationSeverity[] = ["low", "medium", "high"]
export const TRANSLATION_REVIEW_STRICTNESS: TranslationReviewStrictness[] = ["lenient", "balanced", "strict"]
export const TRANSLATION_REVIEW_STYLES: Exclude<TranslationReviewStyle, "custom">[] = ["light", "standard", "detailed"]
const TRANSLATION_REVIEW_STYLE_SETTINGS: Record<
  Exclude<TranslationReviewStyle, "custom">,
  { strictness: TranslationReviewStrictness; severity: TranslationEvaluationSeverity }
> = {
  light: { strictness: "lenient", severity: "medium" },
  standard: { strictness: "balanced", severity: "medium" },
  detailed: { strictness: "strict", severity: "low" },
}

export function resolveTranslationReviewStyle(
  strictness: TranslationReviewStrictness,
  severity: TranslationEvaluationSeverity,
): TranslationReviewStyle {
  const match = TRANSLATION_REVIEW_STYLES.find((style) => {
    const settings = TRANSLATION_REVIEW_STYLE_SETTINGS[style]
    return settings.strictness === strictness && settings.severity === severity
  })
  return match ?? "custom"
}

export function translationReviewStyleSettings(style: Exclude<TranslationReviewStyle, "custom">) {
  return TRANSLATION_REVIEW_STYLE_SETTINGS[style]
}

/** Everything the dialog edits about the translation check. */
export interface TranslationCheckDraft {
  enabled: boolean
  model: string
  retries: string
  temperature: string
  strictness: TranslationReviewStrictness
  severityThreshold: TranslationEvaluationSeverity
  issueTypes: Set<TranslationEvaluationIssueType>
  generateSuggestions: boolean
  onlySuggestWhenConfident: boolean
  includeBookMetadata: boolean
  includeSourceLanguage: boolean
  includeTargetLanguage: boolean
  targetAudience: string
  styleGuidance: string
  terminologyGuidance: string
  additionalGuidance: string
  judgeInstructions: string
}

export function defaultTranslationCheckDraft(): TranslationCheckDraft {
  return {
    enabled: true,
    model: DEFAULT_TRANSLATION_EVALUATION_JUDGE_MODEL,
    retries: String(DEFAULT_TRANSLATION_EVALUATION_MAX_RETRIES),
    temperature: String(DEFAULT_TRANSLATION_EVALUATION_TEMPERATURE),
    strictness: "balanced",
    severityThreshold: DEFAULT_TRANSLATION_EVALUATION_SEVERITY_THRESHOLD,
    issueTypes: new Set(DEFAULT_TRANSLATION_EVALUATION_ISSUE_TYPES),
    generateSuggestions: true,
    onlySuggestWhenConfident: true,
    includeBookMetadata: true,
    includeSourceLanguage: true,
    includeTargetLanguage: true,
    targetAudience: "",
    styleGuidance: "",
    terminologyGuidance: "",
    additionalGuidance: "",
    judgeInstructions: DEFAULT_TRANSLATION_EVALUATION_JUDGE_INSTRUCTIONS,
  }
}

/** Reads the draft from the merged `translation_evaluation` config (defaults when absent). */
export function loadTranslationCheckDraft(value: unknown): TranslationCheckDraft {
  if (!value || typeof value !== "object") return defaultTranslationCheckDraft()
  const te = value as Record<string, unknown>
  const context = te.context && typeof te.context === "object" ? (te.context as Record<string, unknown>) : {}
  return {
    enabled: te.enable_translation_evaluation !== false,
    model: typeof te.judge_model === "string" ? te.judge_model : DEFAULT_TRANSLATION_EVALUATION_JUDGE_MODEL,
    retries: typeof te.max_retries === "number" ? String(te.max_retries) : String(DEFAULT_TRANSLATION_EVALUATION_MAX_RETRIES),
    temperature: typeof te.temperature === "number" ? String(te.temperature) : String(DEFAULT_TRANSLATION_EVALUATION_TEMPERATURE),
    strictness: te.strictness === "lenient" || te.strictness === "strict" ? te.strictness : "balanced",
    severityThreshold:
      te.severity_threshold === "low" || te.severity_threshold === "high"
        ? te.severity_threshold
        : DEFAULT_TRANSLATION_EVALUATION_SEVERITY_THRESHOLD,
    issueTypes: new Set(
      Array.isArray(te.issue_types)
        ? (te.issue_types as string[]).filter((issueType): issueType is TranslationEvaluationIssueType =>
            TRANSLATION_REVIEW_ISSUE_TYPES.includes(issueType as TranslationEvaluationIssueType),
          )
        : DEFAULT_TRANSLATION_EVALUATION_ISSUE_TYPES,
    ),
    generateSuggestions: te.generate_suggestions !== false,
    onlySuggestWhenConfident: te.only_suggest_when_confident !== false,
    includeBookMetadata: context.book_metadata !== false,
    includeSourceLanguage: context.source_language !== false,
    includeTargetLanguage: context.target_language !== false,
    targetAudience: typeof te.target_audience === "string" ? te.target_audience : "",
    styleGuidance: typeof te.style_guidance === "string" ? te.style_guidance : "",
    terminologyGuidance: typeof te.terminology_guidance === "string" ? te.terminology_guidance : "",
    additionalGuidance: typeof te.additional_guidance === "string" ? te.additional_guidance : "",
    judgeInstructions:
      typeof te.judge_instructions === "string" ? te.judge_instructions : DEFAULT_TRANSLATION_EVALUATION_JUDGE_INSTRUCTIONS,
  }
}

const parseNonNegativeInt = (value: string, fallback: number) => {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

const parseTemperature = (value: string) => {
  const parsed = Number.parseFloat(value)
  if (!Number.isFinite(parsed)) return DEFAULT_TRANSLATION_EVALUATION_TEMPERATURE
  return Math.min(2, Math.max(0, parsed))
}

/** The `translation_evaluation` object to write, on top of what the book already has. */
export function buildTranslationCheckConfig(
  draft: TranslationCheckDraft,
  existingConfig: unknown,
): Record<string, unknown> {
  const existing = { ...((existingConfig ?? {}) as Record<string, unknown>) }
  delete existing.batch_size
  const selectedIssueTypes = Array.from(draft.issueTypes)
  const issueTypes = selectedIssueTypes.includes("other")
    ? selectedIssueTypes
    : [...selectedIssueTypes, "other" as const]
  return {
    ...existing,
    enable_translation_evaluation: draft.enabled,
    judge_model: draft.model.trim() || DEFAULT_TRANSLATION_EVALUATION_JUDGE_MODEL,
    max_retries: parseNonNegativeInt(draft.retries, DEFAULT_TRANSLATION_EVALUATION_MAX_RETRIES),
    temperature: parseTemperature(draft.temperature),
    strictness: draft.strictness,
    severity_threshold: draft.severityThreshold,
    issue_types: issueTypes.length > 0 ? issueTypes : DEFAULT_TRANSLATION_EVALUATION_ISSUE_TYPES,
    generate_suggestions: draft.generateSuggestions,
    only_suggest_when_confident: draft.onlySuggestWhenConfident,
    context: {
      book_metadata: draft.includeBookMetadata,
      visible_page_entries: true,
      source_language: draft.includeSourceLanguage,
      target_language: draft.includeTargetLanguage,
    },
    judge_instructions: draft.judgeInstructions.trim() || DEFAULT_TRANSLATION_EVALUATION_JUDGE_INSTRUCTIONS,
    additional_guidance: draft.additionalGuidance.trim() || undefined,
    target_audience: draft.targetAudience.trim() || undefined,
    style_guidance: draft.styleGuidance.trim() || undefined,
    terminology_guidance: draft.terminologyGuidance.trim() || undefined,
  }
}
