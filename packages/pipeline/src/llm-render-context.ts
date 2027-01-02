import { DEFAULT_TYPOGRAPHY } from "@adt/types"
import { getViewportBreakpoints } from "./screenshot.js"
import type { RenderConfig, RenderSectionInput } from "./web-rendering.js"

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
    // Only for a section with hidden text (#1080). Otherwise the prompt block
    // renders nothing, the validator has nothing to look for, and the call
    // context stays the one dependency preparation already evaluates.
    ...(renderContext.hidden_texts?.length ? { hidden_texts: renderContext.hidden_texts } : {}),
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
  }

  return { promptContext, userInstructions, sourcePages }
}
