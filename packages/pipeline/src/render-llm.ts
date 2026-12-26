import { assignActivitySectionIds } from "./catalog-reconciliation.js"
import { neutralizeDirectionMarkup } from "./direction-neutral-html.js"
import { inputSignature } from "./output-freshness.js"
import type { SectionRendering } from "@adt/types"
import { webRenderingLLMSchema, activityAnswersLLMSchema } from "@adt/types"
import { AiProviderError, type LLMModel, type ValidationResult } from "@adt/llm"
import { autoRepairUnderlineActivityHtml } from "./activity-underline-repair.js"
import { validateSectionHtml, isEnumerationMarker } from "./validate-html.js"
import type { ScreenshotRenderer } from "./screenshot.js"
import { buildLlmRenderPromptContext } from "./llm-render-context.js"
import type { RenderConfig, RenderExecutionOptions, RenderNode, RenderSectionInput } from "./web-rendering.js"
import { runVisualReviewLoop } from "./visual-review.js"
import type { ScreenshotReviewResources } from "./screenshot-resources.js"
import { buildTypographyCss, typographyPreservationErrors } from "./typography.js"
import {
  repairTableOfContentsLayout,
  tableOfContentsLayoutErrors,
} from "./toc-layout.js"
import { DEFAULT_TYPOGRAPHY } from "@adt/types"
import { validateTypographyHierarchy } from "./validate-typography-hierarchy.js"
import { inspectOrderingActivityHtml } from "./ordering-contract.js"
import { encodeLegacyEntities } from "./html-serialize.js"
import type { StoryboardComponentDefinition } from "@adt/types"
import {
  StoryboardCompositionError,
  expandStoryboardComponents,
  expandedHostErrors,
  preExpandedHostErrors,
  renderedComponentUsage,
  storyboardComponentTags,
  unavailableComponentErrors,
} from "./storyboard-components.js"

const BUILT_IN_STRICT_REVIEW_PROMPT = "visual_review"
const USER_DIRECTED_REVIEW_PROMPT = "visual_review_flexible"

export function resolveVisualReviewPrompt(configured: string, hasInstructions: boolean): string {
  return hasInstructions && configured === BUILT_IN_STRICT_REVIEW_PROMPT ? USER_DIRECTED_REVIEW_PROMPT : configured
}

/** Dependencies for the optional visual refinement loop. */
export interface VisualRefinementDeps {
  screenshotRenderer: ScreenshotRenderer
  /** Web assets directory, read on every review iteration when no
   *  `screenshotResources` handle is given. */
  webAssetsDir: string
  /**
   * Screenshot resources captured once for this run. Review screenshots are
   * then built only from the handle. A handle that is not frozen fails the
   * section with `ScreenshotResourcesNotFrozenError` before any LLM request.
   */
  screenshotResources?: ScreenshotReviewResources
  /** Resolve an LLM model for visual review (may differ from the generation model). */
  llmModel: LLMModel
  /** Persist a screenshot (base64 PNG) so it can be resolved in the LLM log UI. */
  storeScreenshot?: (base64: string) => void
  /** Book language — review screenshots follow its writing direction. */
  language?: string
}

/**
 * Render a single section as HTML using an LLM.
 * Handles both regular "llm" and "activity" render types.
 *
 * For activity sections (config.renderType === "activity"):
 * - Validation allows activity_gen_* prefixed data-ids
 * - Ordering answers are derived deterministically from validated HTML
 * - Other activities use a second LLM call when config.answerPromptName is set
 */
export async function renderSectionLlm(
  input: RenderSectionInput,
  config: RenderConfig,
  llmModel: LLMModel,
  visualRefinement?: VisualRefinementDeps,
  options: RenderExecutionOptions = {},
): Promise<SectionRendering> {
  // A run admitted on captured screenshot resources must not start, let alone
  // pay for a rendering, when that capture is incomplete.
  if (visualRefinement && config.visualRefinement?.enabled) visualRefinement.screenshotResources?.assertFrozen()

  const isActivity = config.renderType === "activity"
  const taskType = isActivity ? "activity-rendering" : "web-rendering"
  const { section, context: renderContext } = input
  const { promptContext, userInstructions, sourcePages, design, designContext } = buildLlmRenderPromptContext(input, config)

  const phaseModel = (role: "initial" | "answer" | "review", fallback: LLMModel) =>
    options.phaseModel ? options.phaseModel({ pageId: input.pageId, sectionId: section.sectionId, role }, fallback) : fallback

  const designComponents = design?.components

  let rejectedComponentUse = false
  const validateGenerated = (candidate: unknown, context: Record<string, unknown>): ValidationResult => {
    const check = validateWebRendering(candidate, context)
    const content = (candidate as { content?: unknown } | null)?.content
    if (!check.valid && designComponents && typeof content === "string" && storyboardComponentTags(content).length > 0) {
      rejectedComponentUse = true
    }
    return check
  }

  const result = await phaseModel("initial", llmModel).generateObject<{
    reasoning: string
    content: string
  }>({
    schema: webRenderingLLMSchema,
    prompt: config.promptName,
    context: promptContext,
    validate: validateGenerated,
    maxRetries: config.maxRetries,
    maxTokens: 32768,
    temperature: config.temperature,
    reasoningEffort: config.reasoningEffort,
    timeoutMs: config.timeoutMs,
    signal: options.signal,
    log: {
      taskType,
      pageId: input.pageId,
      promptName: config.promptName,
    },
  }).catch((error: unknown) => {
    const cancelled = options.signal?.aborted === true || (error instanceof Error && error.name === "AbortError")
    if (!rejectedComponentUse || cancelled || AiProviderError.is(error)) throw error
    throw new StoryboardCompositionError(error)
  })

  const reviewValidationContext = input.design && designComponents ? { ...promptContext, _designLibrary: input.design.design.components } : promptContext
  let generatedHtml = result.object.content

  // Optional: visual refinement loop — screenshot the HTML and ask an LLM to review
  if (visualRefinement && config.visualRefinement?.enabled) {
    const vr = config.visualRefinement
    const reviewPromptName = resolveVisualReviewPrompt(vr.promptName, !!userInstructions)
    const imagesForScreenshot = new Map<string, { base64: string }>()
    for (const img of renderContext.image_refs) {
      if (img.image_base64) {
        imagesForScreenshot.set(img.image_id, { base64: img.image_base64 })
      }
    }

    const review = await runVisualReviewLoop({
      initialHtml: generatedHtml,
      label: input.label,
      pageId: input.pageId,
      images: imagesForScreenshot,
      deps: {
        llmModel: phaseModel("review", visualRefinement.llmModel),
        screenshotRenderer: visualRefinement.screenshotRenderer,
        webAssetsDir: visualRefinement.webAssetsDir,
        screenshotResources: visualRefinement.screenshotResources,
        storeScreenshot: visualRefinement.storeScreenshot,
        typographyCss: buildTypographyCss(input.typography ?? DEFAULT_TYPOGRAPHY),
        language: visualRefinement.language,
      },
      promptName: reviewPromptName,
      maxIterations: vr.maxIterations,
      timeoutMs: vr.timeoutMs,
      temperature: vr.temperature,
      reasoningEffort: vr.reasoningEffort,
      pageImageBase64: input.pageImageBase64,
      additionalPageImages: input.sourcePages,
      promptContext: {
        ...(designContext && { ...designContext, ...(!isActivity && { styleguide: promptContext.styleguide }) }),
        page_image_base64: input.pageImageBase64,
        section_type: section.sectionType,
        // Prompt text is the LLM cache key: keep the pre-#907 encoding.
        current_html: encodeLegacyEntities(generatedHtml),
        nodes: renderContext.nodes,
        leaf_texts: renderContext.leaf_texts,
        has_merged_content: sourcePages.length > 0,
        user_instructions: userInstructions,
        page_direction: input.pageDirection ?? "",
      },
      originalImageIntroText: "Here is the original page image (this is what the rendered page should resemble):",
      firstIterationScreenshotsText: "\nHere are screenshots of the current rendered HTML at three viewport sizes:\n",
      nextIterationScreenshotsText: "Here are the updated screenshots after your revision:\n",
      trailingContextText: `Section type: ${section.sectionType}`,
      signal: options.signal,
      validateHtml: (candidateHtml) => {
        const check = validateWebRendering(
          { reasoning: "visual-review", content: candidateHtml },
          reviewValidationContext
        )
        if (!check.valid) return { valid: false, errors: check.errors }
        const cleaned = check.cleaned as { reasoning: string; content: string } | undefined
        const cleanedHtml = cleaned?.content ?? candidateHtml
        // Deterministic guard: reject any revision that strips the fixed type
        // scale (the reviewer tends to shrink the intentionally-large text by
        // removing adt-* classes). Rejected revisions keep the prior good HTML.
        const typoErrors = typographyPreservationErrors(generatedHtml, cleanedHtml)
        if (typoErrors.length > 0) return { valid: false, errors: typoErrors }
        return { valid: true, errors: [], cleanedHtml }
      },
    })
    generatedHtml = review.html
  }

  // Persist the same deterministic repair that validation sees. Without this,
  // underline-text sections can validate against repaired HTML while the saved
  // web-rendering node still contains the unrepaired LLM output.
  generatedHtml = autoRepairUnderlineActivityHtml(generatedHtml, section.sectionType)
  if (section.sectionType === "table_of_contents") {
    generatedHtml = repairTableOfContentsLayout(generatedHtml, renderContext.leaf_texts)
  }
  // These repairs run after validation, and the table-of-contents one writes
  // `text-right` on each page number (for a merged row it builds the whole row
  // here). Rewrite once more so a right-to-left page is stored
  // direction-neutral; it changes nothing when the repairs did not.
  generatedHtml = directionNeutral(generatedHtml, input.pageDirection)
  // The answers prompt (an LLM cache key) and the activity-ID hash see the
  // pre-#907 entity encoding, so existing books keep their IDs and cache hits.
  let legacyHtmlCache: string | undefined
  const legacyHtml = () => (legacyHtmlCache ??= encodeLegacyEntities(generatedHtml))

  // Ordering has one inspectable source of truth in the validated HTML. Derive
  // its rank map deterministically so initial render, rerender, Studio editing,
  // preview, and export cannot disagree because of a second LLM response.
  let activityReasoning: string | undefined
  let activityAnswers: Record<string, string | boolean | number> | undefined

  if (section.sectionType === "activity_ordering") {
    const inspection = inspectOrderingActivityHtml(generatedHtml)
    if (!inspection.contract) {
      throw new Error(
        `Validated activity_ordering HTML has no usable ordering contract: ${inspection.errors.join(" ")}`,
      )
    }
    activityReasoning = "Derived deterministically from the validated correct item order."
    activityAnswers = inspection.contract.answers
  } else if (isActivity && config.answerPromptName) {
    const answersResult = await phaseModel("answer", llmModel).generateObject<{
      reasoning: string
      answers: Array<{ id: string; value: string | boolean | number }>
    }>({
      schema: activityAnswersLLMSchema,
      // `value` is a scalar union (string | boolean | number) that a strict
      // native response schema can't express on every provider — Gemini's
      // response_schema rejects the multi-type field outright ("Proto field is
      // not repeating"). Mark the schema loose so the strategy selector routes
      // this call through non-strict JSON mode, which keeps the union intact
      // (booleans stay booleans for the runtime answer scorer) while dropping
      // the strict schema that Gemini refuses.
      looseSchema: true,
      prompt: config.answerPromptName,
      context: {
        ...promptContext,
        activity_html: legacyHtml(),
      },
      maxRetries: config.maxRetries,
      maxTokens: 4096,
      temperature: config.temperature,
      reasoningEffort: config.reasoningEffort,
      timeoutMs: config.timeoutMs,
      signal: options.signal,
      log: {
        taskType: "activity-answers",
        pageId: input.pageId,
        promptName: config.answerPromptName,
      },
    })
    activityReasoning = answersResult.object.reasoning
    // Convert array of {id, value} to record for storage
    activityAnswers = Object.fromEntries(
      answersResult.object.answers.map((a) => [a.id, a.value])
    )
  }

  return assignActivitySectionIds({
    sectionId: section.sectionId,
    sectionIndex: input.sectionIndex,
    sectionType: section.sectionType,
    reasoning: result.object.reasoning,
    html: generatedHtml,
    ...(activityReasoning !== undefined && { activityReasoning }),
    ...(activityAnswers !== undefined && { activityAnswers }),
    ...(design && input.design && {
      storyboardDesign: {
        fingerprint: input.design.design.fingerprint,
        version: input.design.version,
        components: renderedComponentUsage(generatedHtml),
      },
    }),
  }, (id) => `${section.sectionId}_activity_${inputSignature({ id, html: legacyHtml() }).slice(0, 24)}`)
}

/**
 * Newly generated HTML as it is stored for a right-to-left page: rewritten
 * direction-neutral, with the generation-only corrections (SPEC-0024). Any
 * other page's HTML is returned as it is.
 *
 * That includes a left-to-right page of a book with a right-to-left
 * translation. The HTML returned here goes into the messages of the calls
 * that follow (the visual review, the activity answers), and the cache key
 * hashes those messages. Rewriting such a page would make a book that gains
 * or loses a translation run those calls again, for a page that looks the
 * same in its own language. It is made neutral where it is read in the
 * translation instead: `renderPageHtml()` rewrites it as it is packaged or
 * previewed.
 */
function directionNeutral(html: string, pageDirection: unknown): string {
  return pageDirection === "rtl"
    ? neutralizeDirectionMarkup(html, "rtl", { correctMisalignedText: true })
    : html
}

function validateWebRendering(
  result: unknown,
  context: Record<string, unknown>
): ValidationResult {
  const r = result as { reasoning: string; content: string }
  const label = context.label as string
  const leaf_texts = context.leaf_texts as Array<{
    text_id: string
    text_type: string
    text: string
    heading_level?: number
  }>
  const images = context.images as Array<{ image_id: string }>
  const nodes = context.nodes as RenderNode[]
  const group_ids = context.group_ids as string[]
  const isActivity = context._isActivity as boolean | undefined
  const allowNonHeadingFontSizes = context._allowNonHeadingFontSizes as boolean | undefined
  const sectionId = context.section_id as string
  const sectionType = context.section_type as string
  const allowedTextIds = leaf_texts.map((t) => t.text_id)
  const allowedImageIds = images.map((img) => img.image_id)
  const imageUrlPrefix = `/api/books/${label}/images`
  const expectedTexts = new Map(leaf_texts.map((t) => [t.text_id, t.text]))
  const optionalTextIds = collectOptionalTextIds(leaf_texts)
  const designComponents = context._designComponents as StoryboardComponentDefinition[] | undefined
  const designLibrary = context._designLibrary as StoryboardComponentDefinition[] | undefined
  const compositionFailure = (errors: string[]): ValidationResult => ({
    valid: false,
    errors: errors.map((error) => `Component composition: ${error}`),
  })
  let composedHtml = r.content
  if (designLibrary) {
    const hostErrors = expandedHostErrors(r.content, designLibrary)
    if (hostErrors.length > 0) return compositionFailure(hostErrors)
  } else if (designComponents) {
    const forgedErrors = preExpandedHostErrors(r.content)
    if (forgedErrors.length > 0) return compositionFailure(forgedErrors)
    const expansion = expandStoryboardComponents(r.content, designComponents)
    if (expansion.errors.length > 0) return compositionFailure(expansion.errors)
    composedHtml = expansion.html
  } else {
    const unavailable = unavailableComponentErrors(r.content)
    if (unavailable.length > 0) return { valid: false, errors: unavailable }
  }
  let candidateHtml = autoRepairUnderlineActivityHtml(composedHtml, sectionType)
  if (sectionType === "table_of_contents") {
    candidateHtml = repairTableOfContentsLayout(candidateHtml, leaf_texts)
  }
  const minimumEditableElements = minimumLearnerResponseCount(nodes, sectionType)

  const check = validateSectionHtml(
    candidateHtml,
    allowedTextIds,
    allowedImageIds,
    imageUrlPrefix,
    {
      ...(isActivity && { allowActivityGeneratedIds: true }),
      allowedContainerIds: group_ids,
      expectedTexts,
      expectedSectionType: sectionType,
      expectedSectionId: sectionId,
      optionalTextIds,
      expectedContentIdOrder: collectLeafDataIdOrder(nodes),
      minimumEditableElements,
    }
  )
  if (sectionType === "table_of_contents") {
    check.errors.push(...tableOfContentsLayoutErrors(candidateHtml, leaf_texts))
    check.valid = check.errors.length === 0
  }
  const typographyErrors = validateTypographyHierarchy(
    check.sectionHtml ?? candidateHtml,
    leaf_texts,
    { allowNonHeadingFontSizes },
  )
  if (check.valid && typographyErrors.length === 0 && check.sectionHtml) {
    // A right-to-left page is read mirrored in a translation, so it is stored
    // direction-neutral. Repaired here rather than rejected: the rewrite is
    // deterministic, so it cannot cost a retry or fail a page (SPEC-0024).
    // Last, so the checks above see the HTML the repairs before them produced.
    return {
      valid: true,
      errors: [],
      cleaned: { reasoning: r.reasoning, content: directionNeutral(check.sectionHtml, context.page_direction) },
    }
  }

  return { valid: false, errors: [...check.errors, ...typographyErrors] }
}

/** Require one response per explicit question/blank. If the tree only contains
 * an activity instruction (common on mixed page-mode pages), require at least
 * one control so a static screenshot cannot pass validation. Questions and
 * blank leaves often describe the same response, so use the larger count
 * instead of adding them together.
 *
 * Blank leaves that belong to one response count once, so the renderer can
 * follow the activity's real structure:
 * - a placeholder-only line (`___`) directly after another blank in the same
 *   container is an extra writing line for that answer (one textarea), but a
 *   single-character `_` is a per-letter cell and still counts on its own;
 * - in a true/false section, the blank cells of one table row are the true and
 *   false options of one statement (one choice group);
 * - in a letter-cell row that mixes given letters and empty cells, only the
 *   cells with a placeholder are fields (siblings in one container only);
 * - in a multiple-choice or multi-select section, consecutive question
 *   sentences with no options between them are one question. */
export function minimumLearnerResponseCount(nodes: RenderNode[], sectionType?: string): number {
  let questions = 0
  let blanks = 0
  let hasInstruction = false
  const trueFalse = sectionType === "activity_true_false"
  // In choice activities a passage split into consecutive question sentences
  // shares one option set, so a run of adjacent questions is one question.
  const choice = sectionType === "activity_multiple_choice" || sectionType === "activity_multi_select"
  function walkChildren(children: RenderNode[], row: { counted: boolean } | null): void {
    let previousWasBlank = false
    let previousWasQuestion = false
    // Letter-cell rows mix given letters with empty cells under the same role.
    // When a sibling blank shows a placeholder, only placeholder leaves in this
    // container are fields. Scoped to siblings so a word list elsewhere in the
    // section ("1. bingwa", one sentence per word) still counts.
    const placeholderBlanksOnly = children.some((sibling) =>
      sibling.role === "activity_fill_in_the_blank" && hasPlaceholder(sibling.text ?? ""))
    for (const child of children) {
      if (child.role === "activity_fill_in_the_blank") {
        const text = (child.text ?? "").trim()
        previousWasQuestion = false
        if (placeholderBlanksOnly && !hasPlaceholder(text)) {
          previousWasBlank = false
          continue
        }
        const continuationLine = previousWasBlank && text.length > 1 && isPlaceholderOnlyText(text)
        if (row) {
          if (!row.counted) blanks += 1
          row.counted = true
        } else if (!continuationLine) {
          blanks += 1
        }
        previousWasBlank = true
        continue
      }
      previousWasBlank = false
      if (child.role === "activity_question") {
        if (!(choice && previousWasQuestion)) questions += 1
        previousWasQuestion = true
        continue
      }
      previousWasQuestion = false
      if (child.role === "activity_instruction") hasInstruction = true
      const childRow = trueFalse && child.structure === "table_row" ? { counted: false } : row
      walkChildren(child.children ?? [], childRow)
    }
  }
  walkChildren(nodes, null)
  const explicit = Math.max(questions, blanks)
  return explicit > 0 ? explicit : hasInstruction ? 1 : 0
}

const BLANK_PLACEHOLDER_RE = /_|\.{3,}|\[placeholder:/

function hasPlaceholder(text: string): boolean {
  return BLANK_PLACEHOLDER_RE.test(text)
}

function collectLeafDataIdOrder(nodes: RenderNode[]): string[] {
  const ids: string[] = []
  function walk(node: RenderNode): void {
    if (node.role) {
      ids.push(node.node_id)
      return
    }
    for (const child of node.children ?? []) walk(child)
  }
  for (const node of nodes) walk(node)
  return ids
}

// Recognize underscore runs of any length (single-cell crossword blanks emit
// just `"_"`, inline-sentence blanks emit `___`) and dot runs of 3+
// (single dots are normal punctuation).
const TEXTBOOK_BLANK_RE = /_+|\.{3,}/g
const PLACEHOLDER_MARKER_RE = /\[placeholder:[^\]]+\]/g
const OPTIONAL_TEXT_ROLES = new Set([
  "footer",
  "header",
  "page_number",
  "watermark",
])

/** True if the leaf's text is nothing but textbook blank placeholders
 * (`___`, `...`, `[placeholder:...]`) and inert separators (whitespace,
 * `/`, `-`). Such a leaf carries no content the learner needs to see, so
 * the LLM may legitimately replace it with an editable field and drop
 * the source span. */
function isPlaceholderOnlyText(text: string): boolean {
  if (!TEXTBOOK_BLANK_RE.test(text) && !PLACEHOLDER_MARKER_RE.test(text)) {
    return false
  }
  // Reset regex lastIndex (the .test() call above advances stateful global regexes).
  TEXTBOOK_BLANK_RE.lastIndex = 0
  PLACEHOLDER_MARKER_RE.lastIndex = 0
  // Strip `[placeholder:...]` markers first so the dot-run regex doesn't
  // consume their contents and leave a literal `[placeholder:]` behind.
  const stripped = text
    .replace(PLACEHOLDER_MARKER_RE, "")
    .replace(TEXTBOOK_BLANK_RE, "")
    .replace(/[\s/\-]/g, "")
  return stripped.length === 0
}

export function collectOptionalTextIds(
  leafTexts: Array<{ text_id: string; text_type: string; text: string }>
): Set<string> {
  const optional = new Set<string>()
  for (const leaf of leafTexts) {
    if (OPTIONAL_TEXT_ROLES.has(leaf.text_type)) {
      optional.add(leaf.text_id)
      continue
    }
    // Standalone enumeration-marker labels ("1.", "(i)", "(a)"). Matching
    // activities auto-number their items and reliably drop these provided
    // marker labels even when the prompt asks to keep them; treat them as
    // optional so a drop doesn't fail validation and force retries. The LLM is
    // still free to render them (encouraged by the render prompts).
    if (leaf.text_type === "label" && isEnumerationMarker(leaf.text ?? "")) {
      optional.add(leaf.text_id)
      continue
    }
    if (isPlaceholderOnlyText(leaf.text ?? "")) {
      optional.add(leaf.text_id)
    }
  }
  return optional
}
