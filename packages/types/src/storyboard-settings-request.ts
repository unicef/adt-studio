import { z } from "zod"
import { LLMModelId, SpeechGenerationModelId } from "./config.js"
import { StoryboardContextPreparationRequest, StoryboardSettingsDraft, StoryboardSettingsConfirmation } from "./storyboard-preservation.js"

/** The existing config Save normalization, shared by both copies of a Settings draft. */
export const BookConfigWriteOverrides = z.object({
  default_model: LLMModelId.optional(),
  default_image_generation_model: LLMModelId.optional(),
  default_speech_generation_model: SpeechGenerationModelId.optional(),
}).passthrough()
export const NormalizedStoryboardSettingsDraft = StoryboardSettingsDraft.extend({ config: BookConfigWriteOverrides })
export const StoryboardSettingsPreviewRequest = z.object({
  config: BookConfigWriteOverrides,
  storyboardSettingsDraft: NormalizedStoryboardSettingsDraft,
  storyboardSettingsConfirmation: StoryboardSettingsConfirmation.optional(),
}).strict()
export type StoryboardSettingsPreviewRequest = z.infer<typeof StoryboardSettingsPreviewRequest>
export const StoryboardProtectionRequest = z.union([StoryboardContextPreparationRequest, StoryboardSettingsPreviewRequest])
export type StoryboardProtectionRequest = z.infer<typeof StoryboardProtectionRequest>
export const StoryboardSettingsSaveRequest = StoryboardSettingsPreviewRequest.extend({ includeEffectiveConfig: z.literal(true) }).strict()
export type StoryboardSettingsSaveRequest = z.infer<typeof StoryboardSettingsSaveRequest>
export const BookConfigUpdateRequest = z.union([
  StoryboardSettingsSaveRequest,
  z.object({ config: BookConfigWriteOverrides, includeEffectiveConfig: z.boolean().optional(),
    storyboardSettingsDraft: z.never().optional(), storyboardSettingsConfirmation: z.never().optional(),
  }),
])
export type BookConfigUpdateRequest = z.infer<typeof BookConfigUpdateRequest>
