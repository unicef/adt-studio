import { z } from "zod"
import { DefaultModelConfig, LLMModelId, SetupAssistantModelConfig, SpeechGenerationModelId } from "./config.js"
import { ReasoningEffort } from "./llm-inference.js"
import { BookWriterOwner } from "./output-freshness.js"
import { TaskModelsResponse, UpdateDefaultReasoningEffortRequest } from "./task-models.js"

/**
 * SPEC-0011 slice S (#1367), cut G1: the five global model defaults, kept as a
 * sparse user-choice overlay beside the immutable shipped `config.yaml`, in
 * `<BOOKS_DIR>/.adt-studio/settings/`.
 */

/** Owner evidence of the settings writer admission. Its required `format`
 * separates it from the book owner (no format) and the global prompt owner. */
export const SettingsWriterOwner = z.object({
  format: z.literal("adt-settings-owner-v1"),
  token: BookWriterOwner.shape.token,
  pid: BookWriterOwner.shape.pid,
  host: BookWriterOwner.shape.host,
  linuxProcess: BookWriterOwner.shape.linuxProcess,
}).strict()
export type SettingsWriterOwner = z.infer<typeof SettingsWriterOwner>

/** Immutable settings admission reservation: the book's chain shape, its own format. */
export const SettingsWriterReservation = z.object({
  format: z.literal("adt-settings-admission-v1"),
  rootToken: z.string().uuid(),
  owner: SettingsWriterOwner,
  previous: SettingsWriterOwner.optional(),
  predecessorToken: z.string().uuid().optional(),
}).strict()
export type SettingsWriterReservation = z.infer<typeof SettingsWriterReservation>

export const SettingsBusyCode = z.literal("SETTINGS_BUSY")
export type SettingsBusyCode = z.infer<typeof SettingsBusyCode>
/** The same field changed after the revision the client loaded. Nothing was written. */
export const SettingsConflictCode = z.literal("SETTINGS_CONFLICT")
/** Publication failed before the commit: the committed choices are unchanged. */
export const SettingsNotSavedCode = z.literal("SETTINGS_NOT_SAVED")
/** The new revision may or may not be committed. Re-read before retrying. */
export const SettingsOutcomeUnknownCode = z.literal("SETTINGS_OUTCOME_UNKNOWN")
/** The committed choices cannot be read. Nothing falls back to shipped values or history. */
export const SettingsUnreadableCode = z.literal("SETTINGS_UNREADABLE")

/** The G1 fields, by their `config.yaml` key. */
export const G1_FIELDS = [
  "default_model",
  "setup_assistant_model",
  "default_reasoning_effort",
  "default_image_generation_model",
  "default_speech_generation_model",
] as const
export const ModelChoiceField = z.enum(G1_FIELDS)
export type ModelChoiceField = z.infer<typeof ModelChoiceField>

/**
 * `user` is an explicit choice, kept even when equal to a shipped default.
 * `legacy-unknown` is a retained value without choice provenance: pinned like
 * a choice, never labeled shipped. An absent field inherits the shipped value.
 */
export const ModelChoiceState = z.enum(["user", "legacy-unknown"])
export type ModelChoiceState = z.infer<typeof ModelChoiceState>

const choice = <T extends z.ZodTypeAny>(value: T) => z.object({ state: ModelChoiceState, value }).strict()

/** Each field's own schema. `null` is a valid choice only where the field's
 * request schema allows it, and means "not set" for the runtime. */
export const ModelChoiceValues = z.object({
  default_model: choice(LLMModelId).optional(),
  setup_assistant_model: choice(LLMModelId.nullable()).optional(),
  default_reasoning_effort: choice(ReasoningEffort.nullable()).optional(),
  default_image_generation_model: choice(LLMModelId).optional(),
  default_speech_generation_model: choice(SpeechGenerationModelId).optional(),
}).strict()
export type ModelChoiceValues = z.infer<typeof ModelChoiceValues>

const Revision = z.number().int().min(1)

/** The revision at which each path last changed, kept after a Reset so that a
 * stale write of that path still conflicts. */
export const ModelChoiceChangedAt = z.object(
  Object.fromEntries(G1_FIELDS.map(field => [field, Revision.optional()])) as Record<ModelChoiceField, z.ZodOptional<typeof Revision>>,
).strict()
export type ModelChoiceChangedAt = z.infer<typeof ModelChoiceChangedAt>

/** The committed pointer, `models.json`. The only authority for choices. */
export const ModelChoicesDocument = z.object({
  format: z.literal("adt-settings-model-choices-v1"),
  revision: Revision,
  fields: ModelChoiceValues,
  changedAt: ModelChoiceChangedAt,
}).strict().superRefine((doc, ctx) => {
  for (const field of G1_FIELDS) {
    const changed = doc.changedAt[field]
    if (changed !== undefined && changed > doc.revision) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["changedAt", field], message: "changed after the document's revision" })
    }
    if (doc.fields[field] && changed === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["changedAt", field], message: "a choice needs its revision" })
    }
  }
})
export type ModelChoicesDocument = z.infer<typeof ModelChoicesDocument>

/** What a client sees: every G1 field, absent ones included, and the revision
 * to send back as `expectedRevision`. Revision 0 means nothing was ever saved. */
export const ModelChoiceFieldState = z.discriminatedUnion("state", [
  z.object({ state: z.literal("absent"), changedAt: z.number().int().min(0) }).strict(),
  z.object({ state: ModelChoiceState, value: z.unknown(), changedAt: Revision }).strict(),
])
export type ModelChoiceFieldState = z.infer<typeof ModelChoiceFieldState>
export const ModelChoicesSnapshot = z.object({
  revision: z.number().int().min(0),
  fields: z.object(
    Object.fromEntries(G1_FIELDS.map(field => [field, ModelChoiceFieldState])) as Record<ModelChoiceField, typeof ModelChoiceFieldState>,
  ).strict(),
}).strict()
export type ModelChoicesSnapshot = z.infer<typeof ModelChoicesSnapshot>

const ExpectedRevision = { expectedRevision: z.number().int().min(0) }

export const DefaultModelWrite = DefaultModelConfig.extend(ExpectedRevision).strict()
export type DefaultModelWrite = z.infer<typeof DefaultModelWrite>
/** `model: null` is an explicit choice to use the default LLM. Reset removes the choice. */
export const SetupAssistantModelWrite = SetupAssistantModelConfig.extend(ExpectedRevision).strict()
export type SetupAssistantModelWrite = z.infer<typeof SetupAssistantModelWrite>
/** Only the fields sent become choices; an untouched field keeps its state. */
export const SpecializedModelDefaultsWrite = z.object({
  imageGeneration: LLMModelId.optional(),
  speechGeneration: SpeechGenerationModelId.optional(),
  ...ExpectedRevision,
}).strict().refine(value => value.imageGeneration !== undefined || value.speechGeneration !== undefined, {
  message: "Send at least one model",
})
export type SpecializedModelDefaultsWrite = z.infer<typeof SpecializedModelDefaultsWrite>
/** `reasoningEffort: null` is an explicit "no default effort"; `"none"` is its own enum value. */
export const DefaultReasoningEffortWrite = UpdateDefaultReasoningEffortRequest.extend(ExpectedRevision).strict()
export type DefaultReasoningEffortWrite = z.infer<typeof DefaultReasoningEffortWrite>
export const ResetModelChoicesRequest = z.object({
  fields: z.array(ModelChoiceField).min(1).max(G1_FIELDS.length)
    .refine(fields => new Set(fields).size === fields.length, { message: "Each field once" }),
  ...ExpectedRevision,
}).strict()
export type ResetModelChoicesRequest = z.infer<typeof ResetModelChoicesRequest>

/** The G1 responses carry the choices snapshot their values were resolved with. */
export const DefaultModelResponse = z.object({ model: z.string(), choices: ModelChoicesSnapshot })
export type DefaultModelResponse = z.infer<typeof DefaultModelResponse>
export const SetupAssistantModelResponse = z.object({ model: z.string().nullable(), defaultModel: z.string(), choices: ModelChoicesSnapshot })
export type SetupAssistantModelResponse = z.infer<typeof SetupAssistantModelResponse>
export const SpecializedModelDefaultsResponse = z.object({ imageGeneration: z.string(), speechGeneration: z.string(), choices: ModelChoicesSnapshot })
export type SpecializedModelDefaultsResponse = z.infer<typeof SpecializedModelDefaultsResponse>
export const TaskModelsWithChoicesResponse = TaskModelsResponse.extend({ choices: ModelChoicesSnapshot })
export type TaskModelsWithChoicesResponse = z.infer<typeof TaskModelsWithChoicesResponse>

/** Per-path conflict evidence, sent as `details` with `SETTINGS_CONFLICT`. */
export const ModelChoicesConflictDetails = z.object({
  fields: z.array(ModelChoiceField).min(1),
  expectedRevision: z.number().int().min(0),
  choices: ModelChoicesSnapshot,
}).strict()
export type ModelChoicesConflictDetails = z.infer<typeof ModelChoicesConflictDetails>
