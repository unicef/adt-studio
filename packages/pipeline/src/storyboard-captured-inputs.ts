import path from "node:path"
import { configHash } from "@adt/storage"
import { captureLiquidSources, capturePromptSources, createPromptEngine, createContextBoundPromptEngine, isCapturedPromptContexts, type CapturedLiquidSources, type CapturedPromptContexts, type LiquidSourceRequest } from "@adt/llm"
import type { AppConfig } from "@adt/types"
import { canonicalJson } from "@adt/types/fingerprint"
import { buildRenderStrategyResolver } from "./web-rendering.js"
import { resolveVisualReviewModelId } from "./visual-review.js"
import { isFixedLayoutBook } from "./fixed-layout-rendering.js"

/** Where Storyboard's editable inputs come from. The application tier owns
 * template and style guide resolution and injects it here; the pipeline never
 * guesses a search path of its own. Every reader of one book must pass the
 * same sources, or their receipts will not compare equal. */
export interface StoryboardInputSources {
  promptsDir?: string
  /** The shared layout template directory. Defaults to the `templates`
   * sibling of `promptsDir`, as the runners resolve it. */
  templatesDir?: string
  /** Effective guide content supplied by this caller. Undefined means no guide
   * content is consumed (unresolved or intentionally unused by that caller). */
  resolveStyleguide: (name: string) => string | undefined
  /** Prospective Settings drafts, keyed by absolute path. Never persisted. */
  promptSourceOverrides?: Readonly<Record<string, string>>
  templateSourceOverrides?: Readonly<Record<string, string>>
}

/**
 * The configuration, prompt, template and style guide bytes one Storyboard
 * operation was admitted with. It is read once. The operation renders from it
 * through every retry, review iteration and publication, and nothing compares
 * its bytes with the disk afterwards: a later edit belongs to the next
 * operation. The whole handle is frozen, and its maps cannot be written to.
 */
export interface StoryboardCapturedInputs {
  readonly kind: "storyboard-captured-inputs"
  /** The effective configuration the dependencies were resolved for. Render
   * with this one; a later saved change is refused by the live guards. */
  readonly config: AppConfig
  /** Pass to `createPromptEngine`. Book prompts first, then the shared ones. */
  readonly prompts: CapturedLiquidSources | CapturedPromptContexts
  /** Pass to `createTemplateEngine`. A book's own template first, then the
   * shared one: the file the book's template editor shows as selected. */
  readonly templates: CapturedLiquidSources
  readonly styleguide: { readonly name: string | null; readonly content: string | undefined }
  /**
   * True when the capture provably holds every prompt and template byte this
   * configuration can render with. False when a prompt or template picks an
   * include, render or layout target at render time. An evaluated capture
   * covers its prepared contexts; a synchronous namespace capture covers
   * selected namespace sources, not arbitrary inactive history targets.
   * An equal `digest` then cannot certify that an output is still current.
   */
  readonly complete: boolean
  /** Identity of the resolved dependencies: content under logical names for
   * static capture, plus exact evaluated evidence for prepared dynamic input.
   * Unrelated prompts, unused templates, inactive prompt history and version
   * file names are not part of the static projection. Dynamic evidence is
   * deliberately uncertified for ordinary reuse. */
  readonly digest: string
  /** Original protection projection when evaluated context evidence extends
   * the held execution inputs. Additional closure receipts bind that extension;
   * the original page guards keep their original identity. */
  readonly protectionDigest?: string
}

export function storyboardInputSources(input: StoryboardInputSources): StoryboardInputSources {
  return input
}

/** Use the original operation handle. Prepared dynamic inputs require the
 * exact evaluated execution context, not merely a previously observed path. */
export function createStoryboardPromptEngine(captured: StoryboardCapturedInputs) {
  return isCapturedPromptContexts(captured.prompts)
    ? createContextBoundPromptEngine(captured.prompts)
    : createPromptEngine(captured.prompts, { basePromptModelId: captured.config.base_prompt_model })
}

// Mirrors render-llm.ts: a re-render with user instructions swaps the built-in
// strict review prompt for the user-directed one.
const BUILT_IN_STRICT_REVIEW_PROMPT = "visual_review"
const USER_DIRECTED_REVIEW_PROMPT = "visual_review_flexible"
/** Not a section type: resolves to the default strategy. */
const UNMAPPED_SECTION_TYPE = "\u0000unmapped"

/**
 * The prompts and layout templates this configuration can render a Storyboard
 * page with, each with the model whose prompt variant is looked up. Derived
 * from the same strategy resolver the renderer uses, for every mapped section
 * type and the default.
 *
 * A fixed-layout book renders every page from extracted positioned content.
 * Every executor takes that branch for the whole book as soon as one strategy
 * in use is `fixed_layout`, so the LLM and template strategies its other
 * mappings may still name render nothing, and bind nothing here.
 */
export function storyboardInputRequests(config: AppConfig): { prompts: LiquidSourceRequest[]; templates: LiquidSourceRequest[] } {
  if (isFixedLayoutBook(config)) return { prompts: [], templates: [] }
  const resolve = buildRenderStrategyResolver(config)
  const reviewModelId = resolveVisualReviewModelId(config)
  const prompts = new Map<string, LiquidSourceRequest>()
  const templates = new Map<string, LiquidSourceRequest>()
  const prompt = (name: string, modelId: string) => { if (name) prompts.set(JSON.stringify([name, modelId]), { name, modelId }) }
  for (const sectionType of [...Object.keys(config.section_render_strategies ?? {}), UNMAPPED_SECTION_TYPE]) {
    const render = resolve(sectionType)
    if (render.renderType === "template") {
      if (render.templateName) templates.set(render.templateName, { name: render.templateName })
      continue
    }
    if (render.renderType !== "llm" && render.renderType !== "activity") continue
    prompt(render.promptName, render.modelId)
    if (render.renderType === "activity") prompt(render.answerPromptName, render.modelId)
    const review = render.visualRefinement
    if (!review?.enabled) continue
    prompt(review.promptName, reviewModelId)
    if (review.promptName === BUILT_IN_STRICT_REVIEW_PROMPT) prompt(USER_DIRECTED_REVIEW_PROMPT, reviewModelId)
  }
  const sorted = (requests: Map<string, LiquidSourceRequest>) => [...requests].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, request]) => request)
  return { prompts: sorted(prompts), templates: sorted(templates) }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

/**
 * Read Storyboard's inputs once. Call it at admission (or earlier, to issue a
 * receipt) and hand the result to everything that renders or verifies.
 *
 * Only what this configuration resolves to is read and bound: each render,
 * answer and review prompt with its literal include/render/layout targets,
 * each configured layout template, and the selected style guide. An edit to
 * another stage's prompt, or to a template no strategy uses, changes nothing
 * here. Inactive prompt history is neither listed nor read when a version
 * pointer is valid, so the cost does not grow with the number of saved
 * versions.
 *
 * A prompt or template that picks a target at render time cannot be resolved
 * from static syntax alone. The synchronous helper captures its selected
 * namespace and marks it incomplete. Unobserved history-only targets require
 * context preparation; provider-derived targets remain an activation gap.
 */
export function captureStoryboardInputs(bookDir: string, config: AppConfig, input: StoryboardInputSources): StoryboardCapturedInputs {
  const sources = storyboardInputSources(input)
  const effective = deepFreeze(structuredClone(config))
  const requests = storyboardInputRequests(effective)
  const promptRoots = [path.join(bookDir, "prompts"), ...(sources.promptsDir ? [sources.promptsDir] : [])]
  const prompts = capturePromptSources(promptRoots, {
    sourceOverrides: sources.promptSourceOverrides, requests: requests.prompts, basePromptModelId: effective.base_prompt_model,
  })
  const templatesDir = sources.templatesDir ?? (sources.promptsDir ? path.join(path.dirname(sources.promptsDir), "templates") : undefined)
  const templates = captureLiquidSources([path.join(bookDir, "templates"), ...(templatesDir ? [templatesDir] : [])], {
    versioned: false, sourceOverrides: sources.templateSourceOverrides, requests: requests.templates,
  })
  // Only LLM rendering consumes the styleguide. Fixed/template-only execution
  // must not read or bind an unused guide's bytes.
  const name = requests.prompts.length ? effective.styleguide ?? null : null
  if (name && typeof sources.resolveStyleguide !== "function") throw new TypeError("A style guide resolver is required for selected Storyboard guide inputs")
  const content = name ? sources.resolveStyleguide(name) : undefined
  return Object.freeze({
    kind: "storyboard-captured-inputs" as const,
    config: effective,
    prompts, templates,
    styleguide: Object.freeze({ name, content }),
    complete: prompts.complete && templates.complete,
    digest: configHash(canonicalJson({
      prompts: prompts.digest,
      templates: templates.digest,
      styleguide: [name, content === undefined ? null : configHash(content)],
    })),
  })
}
