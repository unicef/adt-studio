import type { StepSettingsSlug } from "../slugs"
import { alwaysLanding, isNotRunState, rememberedStageOutput, rememberedStageState } from "@/components/app/screens/pipeline/shared/stageMemory"

/** The Settings window's first tab: the choices of the step's start page. */
export const CHOICES_TAB = "choices"

/** The settings each step's start page writes ("page_sectioning.mode": one entry of an object setting). */
const CHOICE_KEYS: Partial<Record<StepSettingsSlug, readonly string[]>> = {
  extract: ["start_page", "end_page", "spread_mode", "figure_extraction_mode", "vector_text_grouping", "remove_watermarks"],
  sectioning: ["page_sectioning.mode", "generate_activities"],
  storyboard: ["default_render_strategy", "styleguide"],
  captions: ["image_captioning_grade_level", "image_captioning_user_prompt"],
  quizzes: ["quiz_generation.pages_per_quiz"],
  glossary: ["glossary_amount", "glossary_seed_terms", "glossary_user_prompt"],
  toc: ["toc_mode"],
  translate: ["output_languages", "core_tts.language_normalization", "image_translation.enabled", "image_translation.selected_image_ids"],
  speech: ["speech.default_provider", "speech.word_highlighting"],
}

/** What a setting is while nothing is saved for it (as the start pages read it). */
export const CHOICE_DEFAULTS: Readonly<Record<string, unknown>> = {
  start_page: 1,
  spread_mode: false,
  remove_watermarks: false,
  "page_sectioning.mode": "dynamic",
  generate_activities: true,
  image_captioning_grade_level: "middle",
  "quiz_generation.pages_per_quiz": 3,
  glossary_amount: "standard",
  toc_mode: "extract",
  "core_tts.language_normalization": true,
  "image_translation.enabled": false,
  "speech.default_provider": "openai",
  "speech.word_highlighting": false,
}

export function hasMainChoices(slug: StepSettingsSlug): boolean {
  return slug in CHOICE_KEYS
}

export function choiceKeys(slug: StepSettingsSlug): readonly string[] {
  return CHOICE_KEYS[slug] ?? []
}

/**
 * Whether a step's screen shows results, so its choices need a place in Settings. While it shows its start page the
 * choices are there. `state` is the step's run state; the screen itself remembers what it last showed. `output` is the
 * answer where it is known (Storyboard's built pages stay while its state says "not run").
 */
export function showsResults(label: string, slug: StepSettingsSlug, state: string | null, output?: boolean): boolean {
  if (alwaysLanding(slug) || slug === "validation") return false
  if (output !== undefined) return output
  const seen = rememberedStageOutput(label, slug)
  if (seen) return seen === "results"
  return state !== null && !isNotRunState(state)
}

/** The tab a step's Settings open on: its main choices once it has results. */
export function firstSettingsTab(label: string, slug: StepSettingsSlug, optionsTab: string): string {
  return hasMainChoices(slug) && showsResults(label, slug, rememberedStageState(label, slug)) ? CHOICES_TAB : optionsTab
}
