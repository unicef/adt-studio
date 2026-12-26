import { DEFAULT_TYPOGRAPHY } from "@adt/types"
import { getViewportBreakpoints } from "./screenshot.js"
import type { StoryboardComponentDefinition, StoryboardDesignToken } from "@adt/types"
import { componentPromptEntries, selectComponentCandidates } from "./storyboard-components.js"
import { storyboardDesignAccessFor } from "./storyboard-prompts.js"
import type { ComponentRenderTarget, RenderConfig, RenderContext, RenderSectionInput, StoryboardDesignSnapshot } from "./web-rendering.js"

export interface ConsumedStoryboardDesign {
  styleGuide: string
  tokens: StoryboardDesignToken[]
  components?: StoryboardComponentDefinition[]
}

export function consumedStoryboardDesign(
  snapshot: StoryboardDesignSnapshot | undefined,
  config: ComponentRenderTarget,
  sectionType: string,
  context: Pick<RenderContext, "leaf_texts" | "image_refs">,
): ConsumedStoryboardDesign | undefined {
  const access = storyboardDesignAccessFor(snapshot?.access, config)
  if (!snapshot || !access) return undefined
  const { styleGuide, tokens } = snapshot.design
  return {
    styleGuide,
    tokens,
    ...(access === "components" && {
      components: selectComponentCandidates(snapshot.design, sectionType, [
        ...context.leaf_texts.map((leaf) => leaf.text_type),
        ...(context.image_refs.length > 0 ? ["image"] : []),
      ]),
    }),
  }
}

/** The initial prompt context shared by dependency preparation and execution.
 * Provider-produced answer/review contexts are deliberately built later by
 * their existing callers; they are not available from this input. */
export function buildLlmRenderPromptContext(input: RenderSectionInput, config: RenderConfig) {
  const isActivity = config.renderType === "activity"
  const { section, context: renderContext } = input
  // Trim once: a whitespace-only prompt must read as "no instructions" to both
  // the prompt-selection branch below and the `user_instructions` template guard.
  const userInstructions = (input.userPrompt ?? "").trim()

  // Page images for content merged in from other pages — the prompt shows
  // them after the hosting page's image so the LLM doesn't force-match all
  // content against a page image that doesn't contain it.
  const sourcePages = (input.sourcePages ?? []).map((sp) => ({
    page_id: sp.pageId,
    image_base64: sp.imageBase64,
  }))

  const design = consumedStoryboardDesign(input.design, config, section.sectionType, renderContext)
  const designContext = design && {
    design_guide: design.styleGuide.trim() || "Follow the design tokens below.",
    design_tokens: design.tokens.map(({ name, classes, description }) => ({ name, classes, description })),
    design_components: componentPromptEntries(design.components ?? []),
  }

  const promptContext = {
    label: input.label,
    page_image_base64: input.pageImageBase64,
    source_pages: sourcePages,
    section_id: section.sectionId,
    section_type: section.sectionType,
    nodes: renderContext.nodes,
    leaf_texts: renderContext.leaf_texts,
    images: renderContext.image_refs,
    group_ids: renderContext.group_ids,
    styleguide: input.styleguide ?? "",
    book_fonts: input.bookFonts ?? [],
    typography: (input.typography ?? DEFAULT_TYPOGRAPHY).styles,
    viewports: getViewportBreakpoints(),
    _isActivity: isActivity,
    _allowNonHeadingFontSizes:
      isActivity || config.promptName === "web_generation_html_overlay",
    user_instructions: userInstructions,
    // "rtl" switches on the writing-direction block in the prompts; any other
    // value renders nothing there (SPEC-0024).
    page_direction: input.pageDirection ?? "",
    ...designContext,
    ...(design?.components && { _designComponents: design.components }),
  }

  return { promptContext, userInstructions, sourcePages, design, designContext }
}
