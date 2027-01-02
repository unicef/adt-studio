import { z } from "zod"
import { DefaultModelConfig, LLMModelId, SetupAssistantModelConfig, SpeechGenerationModelId } from "./config.js"
import { ReasoningEffort } from "./llm-inference.js"
import { BookWriterOwner } from "./output-freshness.js"
import { STEP_TASK_MODEL_TARGETS, TaskModelsResponse, UpdateDefaultReasoningEffortRequest, UpdateTaskModelRequest } from "./task-models.js"

/**
 * SPEC-0011 slice S (#1367), cut G1: the five global model defaults, kept as a
 * sparse user-choice overlay beside the immutable shipped `config.yaml`, in
 * `<BOOKS_DIR>/.adt-studio/settings/`. Cut G2 adds the built-in step tasks'
 * own model and reasoning effort (the v2 document).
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

/** The built-in step tasks with a Settings row, by `config.yaml` key. Derived
 * from `STEP_TASK_MODEL_TARGETS`: there is no second registry. */
export const TASK_CHOICE_IDS: readonly string[] = STEP_TASK_MODEL_TARGETS.map(target => target.configKey)
/** Each task's two choice paths, under its own `config.yaml` block. */
export const TASK_CHOICE_KEYS = ["model", "reasoning_effort"] as const
export type TaskChoiceKey = typeof TASK_CHOICE_KEYS[number]
export const taskChoicePath = (taskId: string, key: TaskChoiceKey): string => `tasks.${taskId}.${key}`
const TASK_CHOICE_PATHS = TASK_CHOICE_IDS.flatMap(id => TASK_CHOICE_KEYS.map(key => taskChoicePath(id, key)))
/** A task choice path, `tasks.<configKey>.model` or `tasks.<configKey>.reasoning_effort`. */
export const TaskChoicePath = z.enum(TASK_CHOICE_PATHS as [string, ...string[]])
/** Any path a change, Reset or conflict names: a G1 field or a task path. */
export const ModelChoicePath = z.union([ModelChoiceField, TaskChoicePath])
export type ModelChoicePath = z.infer<typeof ModelChoicePath>

/** One task's choices. `model: null` is an explicit "no own model": the task
 * inherits. `reasoning_effort: null` is an explicit "no own effort". */
export const TaskChoiceValues = z.object({
  model: choice(LLMModelId.nullable()).optional(),
  reasoning_effort: choice(ReasoningEffort.nullable()).optional(),
}).strict()
export type TaskChoiceValues = z.infer<typeof TaskChoiceValues>
const byTask = <T extends z.ZodTypeAny>(schema: T) =>
  z.object(Object.fromEntries(TASK_CHOICE_IDS.map(id => [id, schema.optional()])) as Record<string, z.ZodOptional<T>>).strict()
export const TaskChoicesValues = byTask(TaskChoiceValues)
export type TaskChoicesValues = z.infer<typeof TaskChoicesValues>
export const TaskChoiceChangedAt = z.object({ model: Revision.optional(), reasoning_effort: Revision.optional() }).strict()
export const TaskChoicesChangedAt = byTask(TaskChoiceChangedAt)
export type TaskChoicesChangedAt = z.infer<typeof TaskChoicesChangedAt>

type Revisions = { revision: number; fields: ModelChoiceValues; changedAt: ModelChoiceChangedAt; tasks?: TaskChoicesValues; taskChangedAt?: TaskChoicesChangedAt }
function checkRevisions(doc: Revisions, ctx: z.RefinementCtx): void {
  const check = (choice: unknown, changed: number | undefined, path: (string | number)[]) => {
    if (changed !== undefined && changed > doc.revision) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: "changed after the document's revision" })
    }
    if (choice && changed === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: "a choice needs its revision" })
    }
  }
  for (const field of G1_FIELDS) check(doc.fields[field], doc.changedAt[field], ["changedAt", field])
  for (const id of TASK_CHOICE_IDS) {
    for (const key of TASK_CHOICE_KEYS) check(doc.tasks?.[id]?.[key], doc.taskChangedAt?.[id]?.[key], ["taskChangedAt", id, key])
  }
}

/** The committed pointer as cut G1 wrote it. Still read; never written again. */
export const ModelChoicesDocumentV1 = z.object({
  format: z.literal("adt-settings-model-choices-v1"),
  revision: Revision,
  fields: ModelChoiceValues,
  changedAt: ModelChoiceChangedAt,
}).strict().superRefine(checkRevisions)

/** The committed pointer, `models.json`, as written from cut G2 on: the G1
 * fields and the task choices share one revision counter. A build that reads
 * only v1 refuses this document as unreadable instead of dropping choices. */
export const ModelChoicesDocumentV2 = z.object({
  format: z.literal("adt-settings-model-choices-v2"),
  revision: Revision,
  fields: ModelChoiceValues,
  changedAt: ModelChoiceChangedAt,
  tasks: TaskChoicesValues,
  taskChangedAt: TaskChoicesChangedAt,
}).strict().superRefine(checkRevisions)

/** The committed pointer, `models.json`. The only authority for choices. */
export const ModelChoicesDocument = z.union([ModelChoicesDocumentV1, ModelChoicesDocumentV2])
export type ModelChoicesDocument = z.infer<typeof ModelChoicesDocument>

/** What a client sees: every G1 field, absent ones included, and the revision
 * to send back as `expectedRevision`. Revision 0 means nothing was ever saved. */
export const ModelChoiceFieldState = z.discriminatedUnion("state", [
  z.object({ state: z.literal("absent"), changedAt: z.number().int().min(0) }).strict(),
  z.object({ state: ModelChoiceState, value: z.unknown(), changedAt: Revision }).strict(),
])
export type ModelChoiceFieldState = z.infer<typeof ModelChoiceFieldState>
export const TaskChoiceFieldStates = z.object({ model: ModelChoiceFieldState, reasoning_effort: ModelChoiceFieldState }).strict()
export type TaskChoiceFieldStates = z.infer<typeof TaskChoiceFieldStates>
export const ModelChoicesSnapshot = z.object({
  revision: z.number().int().min(0),
  fields: z.object(
    Object.fromEntries(G1_FIELDS.map(field => [field, ModelChoiceFieldState])) as Record<ModelChoiceField, typeof ModelChoiceFieldState>,
  ).strict(),
  /** Every built-in step task's two paths. Always sent by the server since cut G2. */
  tasks: z.record(z.string(), TaskChoiceFieldStates).optional(),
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
/** A task's own model and effort, sent with the revision the client loaded.
 * Only the fields sent become choices; `null` is an explicit choice. */
export const TaskModelWrite = UpdateTaskModelRequest.innerType().extend(ExpectedRevision).strict()
  .refine((value) => value.model !== undefined || value.reasoningEffort !== undefined, {
    message: "Provide a model or a reasoning effort",
  })
export type TaskModelWrite = z.infer<typeof TaskModelWrite>
export const ResetModelChoicesRequest = z.object({
  fields: z.array(ModelChoicePath).min(1).max(G1_FIELDS.length + TASK_CHOICE_PATHS.length)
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
  fields: z.array(ModelChoicePath).min(1),
  expectedRevision: z.number().int().min(0),
  choices: ModelChoicesSnapshot,
}).strict()
export type ModelChoicesConflictDetails = z.infer<typeof ModelChoicesConflictDetails>
