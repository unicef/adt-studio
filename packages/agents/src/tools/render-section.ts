import path from "node:path"
import {
  loadBookConfig,
  buildRenderStrategyResolver,
  buildRenderContext,
  renderSectionLlm,
  resolveBookLanguage,
  resolvePageDirection,
  resolveRenderStrategyIdentity,
  LEGACY_PROMPT_PRECEDENCE,
  type RenderConfig,
} from "@adt/pipeline"
import { DEFAULT_BASE_PROMPT_MODEL_ID, type CapturedPromptInput, type SectionRendering } from "@adt/types"
import type {
  ContentNodeData,
  PageSectioningSection,
} from "@adt/types"
import type { Storage } from "@adt/storage"
import { capturePromptSources, captureTaskPromptInput, createLLMModel, createPromptEngine, PromptInputUnavailableError, type CapturedPromptSources, type LLMModel, type PromptEngine } from "@adt/llm"
import type { AgentCredentials } from "../credentials.js"

export interface RenderSyntheticActivityInput {
  storage: Storage
  bookLabel: string
  booksDir: string
  promptsDir: string
  configPath?: string
  /** The page this activity will live on — used as visual anchor for the renderer. */
  anchorPageId: string
  /** The section index this activity will occupy after createSection's storage write. */
  sectionIndex: number
  /**
   * The section's immutable id, e.g. `pg001_sec004`. Allocate it with
   * `createSectionIdFactory` from `@adt/pipeline` — never derive it from an
   * array index, which is reused as soon as a delete leaves a gap.
   */
  sectionId: string
  sectionType: string
  /** The agent-emitted sectioning nodes. */
  nodes: ContentNodeData[]
  /** Optional natural-language refinement from the user description. */
  userInstructions?: string
  /** The book's styleguide content (markdown), if any. */
  styleguide?: string
  /** Per-provider keys forwarded to the renderer's LLM client. */
  credentials: AgentCredentials
}

export interface RenderSyntheticActivityResult {
  /** The PageSectioningSection that should be persisted under page-sectioning. */
  section: PageSectioningSection
  /** The SectionRendering that should be persisted under web-rendering. */
  rendering: SectionRendering
  /**
   * The frozen prompt input each phase rendered, with its provenance, under
   * the render strategy's task identity (SPEC-0011 AC-12). Null when the
   * section renders without a task identity (hard defaults, or a template or
   * fixed-layout strategy).
   */
  promptInputs: { render: CapturedPromptInput; answer?: CapturedPromptInput } | null
}

/**
 * Render a synthetic activity section using the pipeline's existing renderer.
 *
 * "Synthetic" here means the section did not come from page-sectioning — the
 * agent invented it. We still go through the same render path so the output
 * inherits the book's styleguide and the activity-template's accessibility
 * patterns. The anchor page's image is used as visual context (its closest
 * visual neighbour); the renderer compares against it for tone/style cues.
 */
export async function renderSyntheticActivity(
  input: RenderSyntheticActivityInput,
): Promise<RenderSyntheticActivityResult> {
  // Build the section we're going to render. isPruned=false at every level
  // (the agent is the authority for what should appear).
  const section: PageSectioningSection = {
    sectionId: input.sectionId,
    sectionType: input.sectionType,
    backgroundColor: "#ffffff",
    textColor: "#000000",
    pageNumber: null,
    isPruned: false,
    nodes: input.nodes,
  }

  // Collect the images the renderer needs to embed previews of in the LLM
  // prompt. We pull base64 for every image leaf the agent referenced AND for
  // every image already on the anchor page (in case the agent referenced an
  // anchor-page image without listing it explicitly).
  const images = new Map<
    string,
    { base64: string; width?: number; height?: number }
  >()
  const collectImageNodes = (node: ContentNodeData): void => {
    if (node.role === "image" && node.nodeId) {
      try {
        const dims = input.storage.getImageDimensions(node.nodeId)
        images.set(node.nodeId, {
          base64: input.storage.getImageBase64(node.nodeId),
          ...(dims?.width != null && { width: dims.width }),
          ...(dims?.height != null && { height: dims.height }),
        })
      } catch {
        // Image not in storage — renderer will produce a broken <img>. The
        // agent must not have called listPageImages first; we keep going.
      }
    }
    if (node.children) {
      for (const c of node.children) collectImageNodes(c)
    }
  }
  for (const top of input.nodes) collectImageNodes(top)

  // Anchor page image — the renderer's `pageImageBase64` slot. The renderer
  // uses this as a visual reference; for a synthetic section the anchor page
  // is the closest analog and grounds tone/scale.
  const pageImageBase64 = (() => {
    try {
      return input.storage.getPageImageBase64(input.anchorPageId)
    } catch {
      // No page screenshot stored; rendering still works, just without
      // visual context. Liquid templates handle empty page_image_base64.
      return ""
    }
  })()

  // Resolve the right RenderConfig for this section type from the book's
  // config. This is what gives us the per-activity-type prompt name, the
  // answer-prompt name (which produces activityAnswers as a second call),
  // and the model id.
  const config = loadBookConfig(input.bookLabel, input.booksDir, input.configPath)
  const resolveConfig = buildRenderStrategyResolver(config)
  const renderConfig: RenderConfig = resolveConfig(input.sectionType)

  // The renderer expects the LLM model to be created with the book's prompt
  // engine + cache dir. Mirror the page-edit-service setup.
  const cacheDir = path.join(
    path.resolve(input.booksDir),
    input.bookLabel,
    ".cache",
  )
  const bookPromptsDir = path.join(
    path.resolve(input.booksDir),
    input.bookLabel,
    "prompts",
  )
  // SPEC-0011 C3: capture, once at admission, exactly the prompts this render
  // sends (legacy model-first lookup, before D) for the model it sends them
  // to: the render prompt, and the answer prompt when renderSectionLlm makes
  // that second call. Both calls render from these bytes. A missing prompt or
  // literal include, or an unreadable one, is reported before any provider
  // call; an unreadable read names the requested prompts, never a host path.
  const requests = [{ name: renderConfig.promptName, modelId: renderConfig.modelId }]
  if (renderConfig.renderType === "activity" && renderConfig.answerPromptName && input.sectionType !== "activity_ordering") {
    requests.push({ name: renderConfig.answerPromptName, modelId: renderConfig.modelId })
  }
  const refuseMissing = (captured: CapturedPromptSources) => {
    const unresolved = captured.requests.find((request) => !request.resolved || request.missing.length > 0)
    if (unresolved) throw new PromptInputUnavailableError(unresolved.missing[0] ?? unresolved.name, "missing")
  }
  const createModel = (promptEngine: PromptEngine) => createLLMModel({
    modelId: renderConfig.modelId,
    cacheDir,
    promptEngine,
    onLog: (entry) => input.storage.appendLlmLog(entry),
    providerCredentials: input.credentials,
  })

  // AC-12: under the strategy's task identity, each phase renders the prompt
  // the shared producer captured for it, and its record describes exactly
  // those bytes. The answer call gets its own model over its own capture.
  const identity = resolveRenderStrategyIdentity(config, input.sectionType)
  let llmModel: LLMModel
  let answerModel: LLMModel | undefined
  let promptInputs: RenderSyntheticActivityResult["promptInputs"] = null
  if (identity) {
    const [render, answer] = requests.map((request) => {
      const frozen = captureTaskPromptInput({
        name: request.name,
        task: identity.task,
        model: { effective: renderConfig.modelId, source: identity.modelSource },
        basePromptModelId: config.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
        roots: { book: bookPromptsDir, prompts: input.promptsDir },
        precedence: LEGACY_PROMPT_PRECEDENCE,
      })
      refuseMissing(frozen.capture)
      return frozen
    })
    llmModel = createModel(render.engine)
    answerModel = answer && createModel(answer.engine)
    promptInputs = { render: render.input, ...(answer ? { answer: answer.input } : {}) }
  } else {
    // No task identity: one capture of the same prompts, without a record.
    let captured: CapturedPromptSources
    try {
      captured = capturePromptSources([bookPromptsDir, input.promptsDir], { requests, basePromptModelId: config.base_prompt_model })
    } catch (cause) {
      throw new PromptInputUnavailableError(requests.map((request) => request.name).join(", "), "unreadable", { cause })
    }
    refuseMissing(captured)
    llmModel = createModel(createPromptEngine(captured))
  }

  const renderContext = buildRenderContext(section, images, input.bookLabel)

  const rendering = await renderSectionLlm(
    {
      label: input.bookLabel,
      pageId: input.anchorPageId,
      pageImageBase64,
      sectionIndex: input.sectionIndex,
      section,
      context: renderContext,
      styleguide: input.styleguide,
      // Same gate as the Storyboard render: a book with a right-to-left
      // language tells the prompt its direction (SPEC-0024).
      pageDirection: resolvePageDirection(
        resolveBookLanguage(input.storage, config),
        config.output_languages,
      ),
      userPrompt: input.userInstructions,
    },
    renderConfig,
    llmModel,
    // No visual-refinement: avoids the screenshot dependency chain for what
    // is already a one-shot creation. Users can re-render the section later
    // through the normal re-render flow if they want visual refinement.
    undefined,
    answerModel ? { phaseModel: ({ role }, fallback) => (role === "answer" ? answerModel! : fallback) } : undefined,
  )

  return { section, rendering, promptInputs }
}
