import { expect, it } from "vitest"
import { AppConfig } from "@adt/types"
import { sectioningConfigInputs, storyboardConfigInputs } from "../generation-config.js"

it("requires an explicit publication-guard decision for every new application setting", () => {
  // Extraction inputs are already persisted/version-bound; other downstream
  // output, agent, UI and scheduling preferences do not drive these generators.
  const unrelated = [
    "accessibility_assessment",
    "agents",
    "apply_body_background",
    "book_format",
    "book_summary",
    "concurrency",
    "core_tts",
    "default_image_generation_model",
    "default_settings",
    "default_speech_generation_model",
    "easy_read",
    "epub_glossary",
    "figure_extraction_mode",
    "font_assignment",
    "glossary",
    "glossary_amount",
    "glossary_seed_terms",
    "glossary_user_prompt",
    "image_captioning",
    "image_captioning_grade_level",
    "image_captioning_user_prompt",
    "image_cropping",
    "image_filters",
    "image_meaningfulness",
    "image_segmentation",
    "image_translation",
    "layout_type",
    "locked_settings",
    "metadata",
    "quiz_generation",
    "rate_limit",
    "remove_watermarks",
    "reviewer_validation",
    "setup_assistant_model",
    "speech",
    "split_mode",
    "spread_mode",
    "spread_pairs",
    "styleguide_generation",
    "toc_generation",
    "toc_mode",
    "translation_evaluation",
    "vector_text_grouping",
  ]
  const config = AppConfig.parse({ structure_types: {}, role_types: {} })
  const projected = new Set([...Object.keys(sectioningConfigInputs(config)), ...Object.keys(storyboardConfigInputs(config))]
    .filter(key => key !== "fixedLayout" && key !== "sectioningMode"))
  expect(unrelated.filter(key => projected.has(key))).toEqual([])
  expect([...new Set([...projected, ...unrelated])].sort()).toEqual(Object.keys(AppConfig.innerType().shape).sort())
})


it("binds actual layout strategies and sectioning mode while ignoring output-format preferences", () => {
  const config = AppConfig.parse({ structure_types: {}, role_types: {}, page_sectioning: { mode: "dynamic" } })
  const preferences = { ...config, book_format: ["epub" as const], layout_type: "storybook" as const }
  expect(sectioningConfigInputs(preferences)).toEqual(sectioningConfigInputs(config))
  expect(storyboardConfigInputs(preferences)).toEqual(storyboardConfigInputs(config))
  const fixed = { ...config, default_render_strategy: "fixed", render_strategies: { fixed: { render_type: "fixed_layout" as const } } }
  expect(sectioningConfigInputs(config).fixedLayout).toBe(false)
  expect(sectioningConfigInputs(fixed).fixedLayout).toBe(true)
  expect(storyboardConfigInputs({ ...config, page_sectioning: { mode: "page" } }).sectioningMode).toBe("page")
  expect(storyboardConfigInputs(config).sectioningMode).toBe("dynamic")
})

it("AC-1: binds the effective Storyboard components setting, so a missing value equals the default-on value", () => {
  const config = AppConfig.parse({ structure_types: {}, role_types: {} })
  expect(config.storyboard_components).toBeUndefined()
  const missing = storyboardConfigInputs(config)
  const on = storyboardConfigInputs({ ...config, storyboard_components: true })
  const off = storyboardConfigInputs({ ...config, storyboard_components: false })
  expect(missing.storyboard_components).toBe(true)
  expect(JSON.stringify(on)).toBe(JSON.stringify(missing))
  expect(off.storyboard_components).toBe(false)
  expect(JSON.stringify(off)).not.toBe(JSON.stringify(missing))
  expect(JSON.stringify(storyboardConfigInputs({ ...config, storyboard_components: undefined }))).toBe(JSON.stringify(missing))
  expect("storyboard_components" in sectioningConfigInputs(config)).toBe(false)
})

it("AC-6: binds the Storyboard design settings, and leaves Style Guide generation settings out", () => {
  const config = AppConfig.parse({ structure_types: {}, role_types: {} })
  const design = AppConfig.parse({ ...config, storyboard_design: { model: "openai:gpt-test", max_retries: 1 } })
  expect(storyboardConfigInputs(design)).not.toEqual(storyboardConfigInputs(config))
  expect(storyboardConfigInputs(design)).toMatchObject({ storyboard_design: { model: "openai:gpt-test", max_retries: 1 } })
  expect(sectioningConfigInputs(design)).toEqual(sectioningConfigInputs(config))
  const styleguide = AppConfig.parse({ ...config, styleguide_generation: { model: "openai:gpt-test" } })
  expect(storyboardConfigInputs(styleguide)).toEqual(storyboardConfigInputs(config))
})