import { visualReviewLLMSchema, DEFAULT_LLM_MODEL_ID, type AppConfig, type ReasoningEffort } from "@adt/types"
import type { LLMModel, Message, ContentPart } from "@adt/llm"
import { buildScreenshotHtml } from "./screenshot-html.js"
import type { ScreenshotReviewResources } from "./screenshot-resources.js"
import { SCREENSHOT_VIEWPORTS, getViewportBreakpoints, type ScreenshotRenderer } from "./screenshot.js"
import { encodeLegacyEntities } from "./html-serialize.js"

export const DEFAULT_VISUAL_REVIEW_MODEL_ID = DEFAULT_LLM_MODEL_ID

export function resolveVisualReviewModelId(config: AppConfig): string {
  return config.visual_review?.model ?? config.default_model ?? DEFAULT_VISUAL_REVIEW_MODEL_ID
}

export interface VisualReviewDeps {
  llmModel: LLMModel
  screenshotRenderer: ScreenshotRenderer
  /** Web assets directory, read on every iteration when no
   *  `screenshotResources` handle is given. */
  webAssetsDir: string
  /**
   * Stylesheet, font and class-scan resources captured once by
   * `prepareStoryboardReviewResources`. Every iteration then builds its
   * screenshot from these same bytes and the web assets directory is never
   * read. A handle that is not frozen fails the review with
   * `ScreenshotResourcesNotFrozenError` before any prompt is rendered or
   * request sent; it does not fall back to the directory.
   * The handle only decides what the screenshots are built from: it adds
   * nothing to the review request, so request and cache identity are unchanged.
   */
  screenshotResources?: ScreenshotReviewResources
  storeScreenshot?: (base64: string) => void
  /** Book typography CSS so review screenshots use the same pinned sizes the
   *  packaged book does (avoids the reviewer fighting the shared scale). */
  typographyCss?: string
  /** Book language, so review screenshots lay out in the direction the reader
   *  uses (right-to-left for Urdu, Arabic, …) instead of always left-to-right. */
  language?: string
}

export interface VisualReviewValidation {
  valid: boolean
  errors: string[]
  cleanedHtml?: string
}

export interface RunVisualReviewLoopOptions {
  initialHtml: string
  label: string
  pageId: string
  images: Map<string, { base64: string }>
  deps: VisualReviewDeps
  promptName: string
  maxIterations: number
  timeoutMs: number
  temperature?: number
  reasoningEffort?: ReasoningEffort
  pageImageBase64?: string
  /**
   * Page images for content merged into the section from other pages —
   * shown after the primary page image so the reviewer doesn't flag merged
   * content as missing from the original.
   */
  additionalPageImages?: Array<{ pageId: string; imageBase64: string }>
  promptContext?: Record<string, unknown>
  originalImageIntroText?: string
  firstIterationScreenshotsText: string
  nextIterationScreenshotsText: string
  trailingContextText: string
  validateHtml: (html: string) => VisualReviewValidation
  signal?: AbortSignal
}

export interface VisualReviewResult {
  html: string
  approved: boolean
}

interface ConversationTurn {
  user: Message
  assistant?: Message
  feedback?: Message
}

function stripMarkdownFence(content: string): string {
  return content
    .replace(/^```(?:html)?\s*\n?/i, "")
    .replace(/\n?```\s*$/, "")
}

function buildConversationWindow(turns: ConversationTurn[]): Message[] {
  // Keep only the most recent turn (carries the latest screenshots and HTML).
  // Earlier turns add tokens (especially base64 screenshots) without helping the
  // model evaluate the current state — the system prompt + the current screenshots
  // are sufficient.
  const selectedTurns = turns.slice(-1)

  const messages: Message[] = []
  for (const turn of selectedTurns) {
    messages.push(turn.user)
    if (turn.assistant) messages.push(turn.assistant)
    if (turn.feedback) messages.push(turn.feedback)
  }
  return messages
}

function normalizeForCompare(s: string): string {
  return s.replace(/\s+/g, " ").trim()
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return
  throw signal.reason instanceof Error ? signal.reason : new Error("Operation aborted")
}

/**
 * Chromium budget for one whole capture — page load, fonts, and the screenshot
 * itself share it. Longer than the shared default because this is a background
 * pass: a dense page can legitimately take a while to lay out, and waiting is
 * cheaper than throwing away a rendering the LLM already paid for.
 */
const SCREENSHOT_TIMEOUT_MS = 60_000
/** One retry — enough for a transient browser hiccup, bounded for a real hang. */
const SCREENSHOT_ATTEMPTS = 2

/** Capture one viewport, retrying a failure once. `null` if it never succeeds. */
async function captureViewport(
  deps: VisualReviewDeps,
  screenshotHtml: string,
  viewport: { label: string; width: number; height: number },
  pageId: string,
  signal?: AbortSignal
): Promise<string | null> {
  for (let attempt = 1; attempt <= SCREENSHOT_ATTEMPTS; attempt++) {
    try {
      return await deps.screenshotRenderer.screenshot(
        screenshotHtml,
        { width: viewport.width, height: viewport.height },
        { signal, timeoutMs: SCREENSHOT_TIMEOUT_MS },
      )
    } catch (err) {
      throwIfAborted(signal)
      const message = err instanceof Error ? err.message : String(err)
      console.warn(
        `[visual-review] ${pageId}: ${viewport.label} screenshot failed` +
          `${attempt < SCREENSHOT_ATTEMPTS ? ", retrying" : ", giving up"}: ${message}`
      )
    }
  }
  return null
}

/**
 * Render one screenshot per viewport.
 *
 * Screenshotting is best-effort: Chromium can time out on a very tall page or
 * die mid-render, and visual refinement is optional polish on top of an already
 * generated page. Returns `null` if any viewport can't be captured, so the
 * caller can keep the current HTML instead of failing the whole page render.
 * Cancellation still propagates.
 */
async function captureViewportScreenshots(
  deps: VisualReviewDeps,
  screenshotHtml: string,
  pageId: string,
  signal?: AbortSignal
): Promise<string[] | null> {
  // Viewports are independent and each takes ~1-2s, so serialising them was a
  // 3-6s tax per iteration. Each retries on its own — a failure in one doesn't
  // redo the captures that already succeeded.
  const results = await Promise.all(
    SCREENSHOT_VIEWPORTS.map((vp) =>
      captureViewport(deps, screenshotHtml, vp, pageId, signal)
    )
  )
  throwIfAborted(signal)
  return results.every((r): r is string => r !== null) ? results : null
}

export async function runVisualReviewLoop(
  options: RunVisualReviewLoopOptions
): Promise<VisualReviewResult> {
  const {
    initialHtml,
    label,
    pageId,
    images,
    deps,
    promptName,
    maxIterations,
    timeoutMs,
    temperature,
    reasoningEffort,
    pageImageBase64,
    additionalPageImages,
    promptContext,
    originalImageIntroText = "Here is the original page image for reference:",
    firstIterationScreenshotsText,
    nextIterationScreenshotsText,
    trailingContextText,
    validateHtml,
    signal,
  } = options

  throwIfAborted(signal)
  // An incomplete capture is refused here, before any prompt or request.
  deps.screenshotResources?.assertFrozen()
  const initialMessages = await deps.llmModel.renderPrompt(promptName, {
    ...(promptContext ?? {}),
    viewports: getViewportBreakpoints(),
  })
  throwIfAborted(signal)
  const systemMsg = initialMessages.find((m) => m.role === "system")
  const systemPrompt = typeof systemMsg?.content === "string" ? systemMsg.content : undefined

  let html = initialHtml
  const turns: ConversationTurn[] = []
  let approved = false
  const seenRevisions = new Set<string>([normalizeForCompare(initialHtml)])
  // Validation feedback carried forward when the previous revision failed
  // structural checks. Surfaced into the next user message so the model can fix
  // it. Cleared after each emit.
  let pendingValidationFeedback: string | null = null

  for (let iteration = 0; iteration < maxIterations; iteration++) {
    throwIfAborted(signal)
    const screenshotHtml = await buildScreenshotHtml({
      sectionHtml: html,
      label,
      images,
      webAssetsDir: deps.webAssetsDir,
      screenshotResources: deps.screenshotResources,
      typographyCss: deps.typographyCss,
      language: deps.language,
    })

    const screenshots = await captureViewportScreenshots(deps, screenshotHtml, pageId, signal)
    // No screenshots means no review is possible. Stop here and hand back the
    // best HTML we have — an unrefined page is far better than a failed one.
    if (!screenshots) break
    throwIfAborted(signal)
    const screenshotParts: ContentPart[] = []
    for (let i = 0; i < SCREENSHOT_VIEWPORTS.length; i++) {
      const vp = SCREENSHOT_VIEWPORTS[i]
      const base64 = screenshots[i]
      deps.storeScreenshot?.(base64)
      screenshotParts.push(
        { type: "text", text: `${vp.label} screenshot (${vp.width}px wide):` },
        { type: "image", image: base64 },
      )
    }

    // Each iteration's user message is self-contained: original page image (if any)
    // + current screenshots + current HTML. The conversation window keeps only the
    // most recent turn, so prior screenshots aren't carried forward.
    const userParts: ContentPart[] = []
    if (pageImageBase64) {
      userParts.push(
        { type: "text", text: originalImageIntroText },
        { type: "image", image: pageImageBase64 },
      )
    }
    for (const sp of additionalPageImages ?? []) {
      userParts.push(
        {
          type: "text",
          text: `This section also includes content merged from another page (${sp.pageId}). That content does NOT appear in the page image above — use this additional page image as its visual reference:`,
        },
        { type: "image", image: sp.imageBase64 },
      )
    }
    userParts.push({
      type: "text",
      text: iteration === 0 ? firstIterationScreenshotsText : nextIterationScreenshotsText,
    })

    userParts.push(...screenshotParts)
    userParts.push({
      type: "text",
      // Prompt text is the LLM cache key: keep the pre-#907 encoding.
      text: `\n${trailingContextText}\n\nCurrent HTML:\n<current_html>\n${encodeLegacyEntities(html)}\n</current_html>`,
    })
    if (pendingValidationFeedback) {
      userParts.push({ type: "text", text: pendingValidationFeedback })
      pendingValidationFeedback = null
    }

    const userMessage: Message = { role: "user", content: userParts }
    turns.push({ user: userMessage })

    const reviewResult = await deps.llmModel.generateObject<{
      approved: boolean
      reasoning: string
      content: string
    }>({
      schema: visualReviewLLMSchema,
      system: systemPrompt,
      messages: buildConversationWindow(turns),
      maxRetries: 2,
      maxTokens: 16384,
      temperature,
      reasoningEffort,
      timeoutMs,
      signal,
      log: {
        taskType: "visual-review",
        pageId,
        promptName,
      },
    })

    const assistantMessage: Message = {
      role: "assistant",
      content: JSON.stringify(reviewResult.object, null, 2),
    }
    turns[turns.length - 1].assistant = assistantMessage

    if (reviewResult.object.approved) {
      approved = true
      break
    }
    if (!reviewResult.object.content) break

    const revised = stripMarkdownFence(reviewResult.object.content)
    const check = validateHtml(revised)

    if (check.valid) {
      const cleaned = check.cleanedHtml ?? revised
      const fingerprint = normalizeForCompare(cleaned)
      // Stop if the model produced a revision we've already seen (no progress).
      if (seenRevisions.has(fingerprint)) break
      seenRevisions.add(fingerprint)
      html = cleaned
    } else {
      // A structurally rejected revision is not an accepted response: exclude
      // only this request's governed candidate (SPEC-0001 AC-25). An ungoverned
      // ordinary raw response is kept, so identical work reuses it (AC-24a).
      // The last valid HTML and every other candidate are unaffected.
      reviewResult.discardCache?.("governed")
      pendingValidationFeedback =
        "Your previous revision failed structural validation with these errors:\n" +
        check.errors.map((e) => `- ${e}`).join("\n") +
        "\n\nThe revision you produced was:\n```html\n" + revised + "\n```\n\n" +
        "Please fix these issues in your next revision."
    }
  }

  return { html, approved }
}
