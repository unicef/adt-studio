import type { StepSettingsSlug } from "../slugs"
import { CHOICES_TAB, hasMainChoices } from "../choices/choiceKeys"

/**
 * How each step's settings dialog is laid out, and what "Restore defaults" on its
 * options level puts back. The tab keys are the dialog's URL state
 * (`/pipeline/$label/$step/settings/$tab`).
 */
export interface StepDialogLevels {
  /** The options level's tab, or null when the step opens straight on its one instruction. */
  optionsTab: string | null
  /** Every tab the dialog can show (options first). Unknown tabs fall back to the first. */
  tabs: readonly string[]
  /** Book config keys this step's options own; restoring removes them from the book config. */
  configKeys: readonly string[]
  /** Prompts this step's instructions own; restoring drops the book's own copies. */
  prompts: readonly string[]
  /**
   * When saved changes take effect, for the header subtitle: "run" (run the step again,
   * the default) or "preview" (the next time the preview is built, e.g. the accessibility check).
   */
  applies?: "run" | "preview"
}

export const STEP_DIALOG_LEVELS: Record<StepSettingsSlug, StepDialogLevels> = {
  extract: {
    optionsTab: "general",
    tabs: ["general", "metadata-prompt", "meaningfulness-prompt", "cropping-prompt", "segmentation-prompt"],
    configKeys: ["editing_language", "image_filters", "metadata", "image_meaningfulness", "image_cropping", "image_segmentation"],
    prompts: ["metadata_extraction", "image_meaningfulness", "image_cropping", "image_segmentation"],
  },
  sectioning: {
    optionsTab: "general",
    tabs: ["general", "section-types", "container-types", "text-types", "sectioning-prompt", "refinement-prompt"],
    configKeys: [
      "page_sectioning",
      "generate_activities",
      "section_types",
      "disabled_section_types",
      "pruned_section_types",
      "section_render_strategies",
      "structure_types",
      "role_types",
      "pruned_role_types",
    ],
    prompts: ["page_sectioning", "page_sectioning_refinement"],
  },
  storyboard: {
    optionsTab: "general",
    tabs: [
      "general",
      "layout-templates",
      "fonts",
      "text-sizes",
      "rendering-prompt",
      "activity-prompts",
      "image-generation",
      "visual-review-prompt",
    ],
    configKeys: [
      "default_render_strategy",
      "render_strategies",
      "styleguide",
      "apply_body_background",
      "visual_review_max_iterations",
      "visual_review_prompt",
    ],
    // Page design (the AI layouts' prompts), Activities (each type and its answers),
    // Picture generation, Page check.
    prompts: [
      "web_generation_html",
      "web_generation_html_overlay",
      "activity_multiple_choice",
      "activity_multiple_choice_answers",
      "activity_multi_select",
      "activity_multi_select_answers",
      "activity_underline_text",
      "activity_underline_text_answers",
      "activity_true_false",
      "activity_true_false_answers",
      "activity_fill_in_the_blank",
      "activity_fill_in_the_blank_answers",
      "activity_fill_in_a_table",
      "activity_fill_in_a_table_answers",
      "activity_matching",
      "activity_matching_answers",
      "activity_sorting",
      "activity_sorting_answers",
      "activity_ordering",
      "activity_open_ended_answer",
      "ai_image_generation",
      "ai_image_edit",
      "visual_review",
      "visual_review_flexible",
    ],
  },
  captions: {
    optionsTab: null,
    tabs: ["general"],
    configKeys: ["image_captioning"],
    prompts: ["image_captioning"],
  },
  toc: {
    optionsTab: null,
    tabs: ["general"],
    configKeys: ["toc_generation"],
    prompts: ["toc_generation"],
  },
  glossary: {
    optionsTab: null,
    tabs: ["general"],
    configKeys: ["glossary"],
    prompts: ["glossary"],
  },
  "easy-read": {
    optionsTab: "general",
    tabs: ["general", "easy-read-prompt"],
    configKeys: ["easy_read"],
    // The default instruction file; a book may point `easy_read.prompt` at another one.
    prompts: ["easy_read"],
  },
  quizzes: {
    optionsTab: "general",
    tabs: ["general", "section-types", "prompt"],
    configKeys: ["quiz_generation"],
    prompts: ["quiz_generation"],
  },
  translate: {
    optionsTab: "general",
    tabs: ["general", "what-to-check", "more-check-settings", "core-tts-profiles", "prompt", "image-translation"],
    configKeys: ["output_languages", "translation", "translation_evaluation", "image_translation"],
    prompts: ["translation", "image_translation"],
  },
  speech: {
    optionsTab: "general",
    tabs: ["general", "voices", "default-voices", "service-settings", "speech-prompts"],
    configKeys: ["speech"],
    prompts: [],
  },
  validation: {
    optionsTab: "general",
    applies: "preview",
    tabs: ["general", "reviewer-checklist"],
    configKeys: ["accessibility_assessment", "reviewer_validation"],
    prompts: [],
  },
}

export function stepDialogLevels(slug: StepSettingsSlug): StepDialogLevels {
  return STEP_DIALOG_LEVELS[slug]
}

/** The tab the dialog opens on: the options level, or the only instruction. */
export function defaultDialogTab(slug: StepSettingsSlug): string {
  const levels = STEP_DIALOG_LEVELS[slug]
  return levels.optionsTab ?? levels.tabs[0] ?? "general"
}

export function isDialogTab(slug: StepSettingsSlug, tab: string): boolean {
  return STEP_DIALOG_LEVELS[slug].tabs.includes(tab) || (tab === CHOICES_TAB && hasMainChoices(slug))
}
