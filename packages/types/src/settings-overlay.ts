import { z } from "zod"
import { DefaultModelConfig, LLMModelId, SetupAssistantModelConfig, SpeechGenerationModelId } from "./config.js"
import { ReasoningEffort } from "./llm-inference.js"
import { BookWriterOwner } from "./output-freshness.js"
import { STEP_TASK_MODEL_TARGETS, TaskModelsResponse, UpdateDefaultReasoningEffortRequest, UpdateTaskModelRequest } from "./task-models.js"
import { VoiceMapEntry, VoicesConfig } from "./speech.js"
import { safeParseModelId } from "./model-id.js"

/**
 * SPEC-0011 slice S (#1367), cut G1: the five global model defaults, kept as a
 * sparse user-choice overlay beside the immutable shipped `config.yaml`, in
 * `<BOOKS_DIR>/.adt-studio/settings/`. Cut G2 adds the built-in step tasks'
 * own model and reasoning effort (the v2 document). Cut G3 adds the three
 * global Speech maps, `voices.yaml`, `speech_instructions.yaml` and
 * `core_tts_profiles.yaml`, one choice per entry (the v3 document).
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

/** The three global Speech maps (cut G3), each keyed like its shipped file. */
export const SPEECH_CHOICE_MAPS = ["voices", "instructions", "core_tts_profiles"] as const
export const SpeechChoiceMap = z.enum(SPEECH_CHOICE_MAPS)
export type SpeechChoiceMap = z.infer<typeof SpeechChoiceMap>

/** Language and provider keys are the files' own free strings. Only
 * `__proto__` is refused: no JavaScript object can hold it as a plain key, so
 * it could never be saved, read back or resolved. */
const SpeechKey = z.string().refine((key) => key !== "__proto__", { message: "This key cannot be stored" })

/** A structured path to one Speech entry: never a dotted string, so a key may
 * contain any character, dots included. */
export const SpeechChoicePath = z.discriminatedUnion("map", [
  z.object({ map: z.literal("voices"), provider: SpeechKey, language: SpeechKey }).strict(),
  z.object({ map: z.literal("instructions"), language: SpeechKey }).strict(),
  z.object({ map: z.literal("core_tts_profiles"), language: SpeechKey }).strict(),
])
export type SpeechChoicePath = z.infer<typeof SpeechChoicePath>

/** One entry's choice. `value: null` is the user's removal of a shipped entry:
 * the key is deleted from the map, and resolution falls to the base language
 * or `default` exactly as when the entry is missing from the file. `""` is a
 * distinct explicit value where the entry's schema allows it. */
export const VoiceChoiceValue = VoiceMapEntry.nullable()
export const TextChoiceValue = z.string().nullable()
const speechRecord = <T extends z.ZodTypeAny>(schema: T) => z.record(SpeechKey, schema)
export const SpeechChoicesValues = z.object({
  voices: speechRecord(speechRecord(choice(VoiceChoiceValue))),
  instructions: speechRecord(choice(TextChoiceValue)),
  core_tts_profiles: speechRecord(choice(TextChoiceValue)),
}).strict()
export type SpeechChoicesValues = z.infer<typeof SpeechChoicesValues>
export const SpeechChoicesChangedAt = z.object({
  voices: speechRecord(speechRecord(Revision)),
  instructions: speechRecord(Revision),
  core_tts_profiles: speechRecord(Revision),
}).strict()
export type SpeechChoicesChangedAt = z.infer<typeof SpeechChoicesChangedAt>

/** A render strategy's task choices, keyed by the strategy name exactly as the
 * shipped `config.yaml` writes it under `render_strategies`. A choice applies
 * only while that name is an `llm` or `activity` strategy of the config it is
 * laid on; otherwise it is kept, unapplied, and listed as unavailable. */
const StrategyKey = z.string().min(1).refine((key) => key !== "__proto__", { message: "This key cannot be stored" })
/** A structured path to one strategy field: never a dotted string, so a name
 * may contain any character. */
export const StrategyChoicePath = z.object({ strategy: StrategyKey, field: z.enum(TASK_CHOICE_KEYS) }).strict()
export type StrategyChoicePath = z.infer<typeof StrategyChoicePath>
export const StrategyChoicesValues = z.record(StrategyKey, TaskChoiceValues)
export type StrategyChoicesValues = z.infer<typeof StrategyChoicesValues>
export const StrategyChoicesChangedAt = z.record(StrategyKey, TaskChoiceChangedAt)
export type StrategyChoicesChangedAt = z.infer<typeof StrategyChoicesChangedAt>
/** Any path a Reset or conflict names. */
export const SettingsChoicePath = z.union([ModelChoicePath, StrategyChoicePath])
export type SettingsChoicePath = z.infer<typeof SettingsChoicePath>

/** A registered custom prompt model ID, exactly as `PUT /prompt-models` has
 * always normalized and accepted it: trimmed, lowercased, with an explicit
 * provider. `LLMModelId` is not used: it accepts IDs without a provider and
 * rewrites the provider part. */
export const normalizePromptModelRegistrationId = (value: string): string => value.trim().toLowerCase()
export function isPromptModelRegistrationId(value: string): boolean {
  if (value !== normalizePromptModelRegistrationId(value)) return false
  const parsed = safeParseModelId(value)
  return parsed.ok && !parsed.value.usedLegacyDefault
}
export const PromptModelRegistrationId = z.string().refine(isPromptModelRegistrationId, { message: "Invalid model id" })
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)

/** One `.models.json` that was imported or settled by the user. */
export const SettledLegacyPromptModels = z.object({
  sha256: Sha256,
  byteLength: z.number().int().min(0),
  parsed: z.enum(["list", "malformed"]),
}).strict()
export type SettledLegacyPromptModels = z.infer<typeof SettledLegacyPromptModels>

/** The custom prompt models, one ordered list chosen as a whole. An empty list
 * is a choice; a missing section means nothing was ever chosen or imported. */
export const PromptModelRegistrations = z.object({
  state: ModelChoiceState,
  value: z.array(PromptModelRegistrationId)
    .refine(ids => new Set(ids).size === ids.length, { message: "Each model once" }),
  changedAt: Revision,
  /** New for every commit of this section, so a restored older file is never
   * mistaken for the state that replaced it. */
  publicationId: z.string().uuid(),
  /** Keyed by the SHA-256 of the prompts folder's canonical path: installs
   * that share one books folder each have their own `.models.json`. */
  settledLegacy: z.record(Sha256, SettledLegacyPromptModels).optional(),
}).strict()
export type PromptModelRegistrations = z.infer<typeof PromptModelRegistrations>

/** The identity of one configured books folder's Settings. The file's name is
 * only how the record is found; `rootId` is the identity. */
export const SettingsRootRecord = z.object({
  format: z.literal("adt-settings-root-v1"),
  rootId: z.string().uuid(),
}).strict()
export type SettingsRootRecord = z.infer<typeof SettingsRootRecord>

type Revisions = { revision: number; fields: ModelChoiceValues; changedAt: ModelChoiceChangedAt; tasks?: TaskChoicesValues; taskChangedAt?: TaskChoicesChangedAt; speech?: SpeechChoicesValues; speechChangedAt?: SpeechChoicesChangedAt; strategies?: StrategyChoicesValues; strategyChangedAt?: StrategyChoicesChangedAt; promptModelRegistrations?: PromptModelRegistrations }
function checkRevisions(doc: Revisions, ctx: z.RefinementCtx): void {
  const check = (choice: unknown, changed: number | undefined, path: (string | number)[]) => {
    if (changed !== undefined && changed > doc.revision) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: "changed after the document's revision" })
    }
    if (choice && changed === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path, message: "a choice needs its revision" })
    }
  }
  check(doc.promptModelRegistrations, doc.promptModelRegistrations?.changedAt, ["promptModelRegistrations", "changedAt"])
  for (const field of G1_FIELDS) check(doc.fields[field], doc.changedAt[field], ["changedAt", field])
  for (const id of TASK_CHOICE_IDS) {
    for (const key of TASK_CHOICE_KEYS) check(doc.tasks?.[id]?.[key], doc.taskChangedAt?.[id]?.[key], ["taskChangedAt", id, key])
  }
  const own = <T>(entries: Record<string, T> | undefined, key: string): T | undefined =>
    entries && Object.prototype.hasOwnProperty.call(entries, key) ? entries[key] : undefined
  for (const [name, entry] of Object.entries(doc.strategies ?? {})) {
    for (const key of TASK_CHOICE_KEYS) check(entry[key], own(doc.strategyChangedAt, name)?.[key], ["strategyChangedAt", name, key])
  }
  for (const [name, changed] of Object.entries(doc.strategyChangedAt ?? {})) {
    for (const key of TASK_CHOICE_KEYS) check(undefined, changed[key], ["strategyChangedAt", name, key])
  }
  if (!doc.speech || !doc.speechChangedAt) return
  const { speech, speechChangedAt } = doc
  for (const [provider, languages] of Object.entries(speech.voices)) {
    for (const [language, entry] of Object.entries(languages)) check(entry, speechChangedAt.voices[provider]?.[language], ["speechChangedAt", "voices", provider, language])
  }
  for (const map of ["instructions", "core_tts_profiles"] as const) {
    for (const [language, entry] of Object.entries(speech[map])) check(entry, speechChangedAt[map][language], ["speechChangedAt", map, language])
  }
  for (const [provider, languages] of Object.entries(speechChangedAt.voices)) {
    for (const [language, changed] of Object.entries(languages)) check(undefined, changed, ["speechChangedAt", "voices", provider, language])
  }
  for (const map of ["instructions", "core_tts_profiles"] as const) {
    for (const [language, changed] of Object.entries(speechChangedAt[map])) check(undefined, changed, ["speechChangedAt", map, language])
  }
}

/** The committed pointer as cut G1 wrote it. Still read; never written again. */
export const ModelChoicesDocumentV1 = z.object({
  format: z.literal("adt-settings-model-choices-v1"),
  revision: Revision,
  fields: ModelChoiceValues,
  changedAt: ModelChoiceChangedAt,
}).strict().superRefine(checkRevisions)

/** The committed pointer, `models.json`, as cut G2 wrote it: the G1 fields and
 * the task choices share one revision counter. Still read; never written again.
 * A build that reads only v1 refuses this document as unreadable. */
export const ModelChoicesDocumentV2 = z.object({
  format: z.literal("adt-settings-model-choices-v2"),
  revision: Revision,
  fields: ModelChoiceValues,
  changedAt: ModelChoiceChangedAt,
  tasks: TaskChoicesValues,
  taskChangedAt: TaskChoicesChangedAt,
}).strict().superRefine(checkRevisions)

/** The committed pointer, `models.json`, as written from cut G3 on: the G1
 * fields, the task choices and the Speech map entries share one revision. A
 * build that reads only v1 or v2 refuses this document as unreadable instead
 * of dropping or ignoring choices. */
export const ModelChoicesDocumentV3 = z.object({
  format: z.literal("adt-settings-model-choices-v3"),
  revision: Revision,
  fields: ModelChoiceValues,
  changedAt: ModelChoiceChangedAt,
  tasks: TaskChoicesValues,
  taskChangedAt: TaskChoicesChangedAt,
  speech: SpeechChoicesValues,
  speechChangedAt: SpeechChoicesChangedAt,
  /** Render-strategy choices. Absent in a v3 file written before they existed. */
  strategies: StrategyChoicesValues.optional(),
  strategyChangedAt: StrategyChoicesChangedAt.optional(),
  /** Custom prompt models. Absent in a v3 file written before they moved here. */
  promptModelRegistrations: PromptModelRegistrations.optional(),
}).strict().superRefine(checkRevisions)

/** The committed pointer, `models.json`. The only authority for choices. */
export const ModelChoicesDocument = z.union([ModelChoicesDocumentV1, ModelChoicesDocumentV2, ModelChoicesDocumentV3])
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
  /** Every Speech entry that holds a choice or was ever changed (cut G3). An
   * entry not listed is absent and has never changed (`changedAt` 0). */
  speech: z.object({
    voices: z.record(z.string(), z.record(z.string(), ModelChoiceFieldState)),
    instructions: z.record(z.string(), ModelChoiceFieldState),
    core_tts_profiles: z.record(z.string(), ModelChoiceFieldState),
  }).strict().optional(),
  /** Every render strategy that holds a choice or was ever changed, with both
   * paths. A strategy not listed is absent and has never changed. */
  strategies: z.record(z.string(), TaskChoiceFieldStates).optional(),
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
  fields: z.array(SettingsChoicePath).min(1).max(G1_FIELDS.length + TASK_CHOICE_PATHS.length + 512)
    .refine(fields => new Set(fields.map(field => JSON.stringify(field))).size === fields.length, { message: "Each field once" }),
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
/** A render strategy whose stored choices do not apply: its name is not an
 * `llm` or `activity` strategy of the shipped config (deleted, renamed or
 * retyped). Both paths are listed so each can be Reset on its own. */
export const UnavailableStrategyChoices = z.object({
  name: z.string().min(1),
  model: ModelChoiceFieldState,
  reasoning_effort: ModelChoiceFieldState,
}).strict()
export type UnavailableStrategyChoices = z.infer<typeof UnavailableStrategyChoices>
export const TaskModelsWithChoicesResponse = TaskModelsResponse.extend({
  choices: ModelChoicesSnapshot,
  unavailableStrategies: z.array(UnavailableStrategyChoices),
})
export type TaskModelsWithChoicesResponse = z.infer<typeof TaskModelsWithChoicesResponse>

/** One Speech write: `set` records the value as the user's choice (kept even
 * when equal to the shipped entry); `remove` hides a shipped entry (a `null`
 * choice) or, for an entry the file does not ship, drops the user's own one;
 * `reset` removes the choice so the shipped entry, if any, applies again. */
const VoiceKeys = { provider: SpeechKey, language: SpeechKey }
const TextKeys = { language: SpeechKey }
export const VoiceChoiceChange = z.discriminatedUnion("action", [
  z.object({ ...VoiceKeys, action: z.literal("set"), value: VoiceMapEntry }).strict(),
  z.object({ ...VoiceKeys, action: z.literal("remove") }).strict(),
  z.object({ ...VoiceKeys, action: z.literal("reset") }).strict(),
])
export const TextChoiceChange = z.discriminatedUnion("action", [
  z.object({ ...TextKeys, action: z.literal("set"), value: z.string() }).strict(),
  z.object({ ...TextKeys, action: z.literal("remove") }).strict(),
  z.object({ ...TextKeys, action: z.literal("reset") }).strict(),
])
const onePerKey = (changes: Array<{ provider?: string; language: string }>) =>
  new Set(changes.map((change) => JSON.stringify([change.provider ?? null, change.language]))).size === changes.length
export const VoicesChoicesWrite = z.object({
  changes: z.array(VoiceChoiceChange).min(1),
  ...ExpectedRevision,
}).strict().refine((body) => onePerKey(body.changes), { message: "Each entry once" })
export type VoicesChoicesWrite = z.infer<typeof VoicesChoicesWrite>
/** The instructions and Core TTS profile maps: language → text, as the readers use them. */
export const TextMapChoicesWrite = z.object({
  changes: z.array(TextChoiceChange).min(1),
  ...ExpectedRevision,
}).strict().refine((body) => onePerKey(body.changes), { message: "Each entry once" })
export type TextMapChoicesWrite = z.infer<typeof TextMapChoicesWrite>

/** Each Speech map as the runtime resolves it, the shipped files alone, and
 * the committed choices with the revision to send back. */
export const SpeechChoicesResponse = z.object({
  effective: z.object({ voices: VoicesConfig, instructions: z.record(z.string(), z.string()), core_tts_profiles: z.record(z.string(), z.string()) }),
  shipped: z.object({ voices: VoicesConfig, instructions: z.record(z.string(), z.string()), core_tts_profiles: z.record(z.string(), z.string()) }),
  choices: ModelChoicesSnapshot,
})
export type SpeechChoicesResponse = z.infer<typeof SpeechChoicesResponse>

/** Per-path conflict evidence, sent as `details` with `SETTINGS_CONFLICT`. */
export const ModelChoicesConflictDetails = z.object({
  fields: z.array(z.union([ModelChoicePath, StrategyChoicePath, SpeechChoicePath])).min(1),
  expectedRevision: z.number().int().min(0),
  choices: ModelChoicesSnapshot,
}).strict()
export type ModelChoicesConflictDetails = z.infer<typeof ModelChoicesConflictDetails>

/** A `.models.json` in the prompts folder that this list was not taken from. */
export const PromptModelsLegacyChange = z.discriminatedUnion("status", [
  z.object({ status: z.literal("changed"), sha256: Sha256, models: z.array(z.string()) }).strict(),
  z.object({ status: z.literal("malformed"), sha256: Sha256 }).strict(),
  z.object({ status: z.literal("unreadable") }).strict(),
  z.object({ status: z.literal("too-large") }).strict(),
])
export type PromptModelsLegacyChange = z.infer<typeof PromptModelsLegacyChange>
export const PromptModelsInitializationReason = z.enum([
  "root-missing", "root-damaged", "not-imported", "legacy-malformed", "legacy-unreadable", "legacy-too-large",
])
export type PromptModelsInitializationReason = z.infer<typeof PromptModelsInitializationReason>

/** `GET /prompt-models`, also the answer to every registration write. */
export const PromptModelsResponse = z.object({
  models: z.array(z.string()),
  /** Opaque. Sent back with a save; null while there is no usable root record. */
  registrationRevision: z.string().nullable(),
  registrationState: z.enum(["absent", "user", "legacy-unknown"]),
  /** False: the list is unknown, not empty. */
  complete: z.boolean(),
  legacyChange: PromptModelsLegacyChange.nullable(),
  /** Why the set-up is incomplete. `file` names a damaged root record. */
  initialization: z.object({ reason: PromptModelsInitializationReason, file: z.string().optional() }).strict().nullable(),
}).strict()
export type PromptModelsResponse = z.infer<typeof PromptModelsResponse>

/** Sent with a save that stopped at a history copy differing from the committed
 * revision: what the user has to move before anything can be saved again. */
export const SettingsHistoryCopy = z.object({ file: z.string(), folder: z.string(), revision: z.number().int() })
export type SettingsHistoryCopy = z.infer<typeof SettingsHistoryCopy>

/** The part of `PUT /prompt-models` beside `models`. `settleLegacy` names the
 * exact changed file the user was shown, and `legacyAction` what they chose. */
export const PromptModelsWriteOptions = z.object({
  expectedRegistrationRevision: z.string().nullish(),
  settleLegacy: Sha256.optional(),
  legacyAction: z.enum(["keep-current", "use-other"]).optional(),
}).refine(value => (value.settleLegacy === undefined) === (value.legacyAction === undefined), {
  message: "Send settleLegacy and legacyAction together",
})
export type PromptModelsWriteOptions = z.infer<typeof PromptModelsWriteOptions>
export const SettingsRevisionRequiredCode = z.literal("SETTINGS_REVISION_REQUIRED")
/** This books folder has no usable Settings root record. */
export const SettingsRootUnavailableCode = z.literal("SETTINGS_ROOT_UNAVAILABLE")
