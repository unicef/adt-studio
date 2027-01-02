import { useEffect, useMemo, useRef, useState } from "react"
import { useServerSyncedDraft } from "../modelChoices"
import { useLingui } from "@lingui/react/macro"
import {
  fitReasoningEffort,
  resolveInheritedTaskModel,
  taskModelApplies,
  taskChoicePath,
  type InheritedModelSource,
  type SettingsChoicePath,
  type UnavailableStrategyChoices,
  type ReasoningEffort,
  type ReasoningEffortSupport,
  type TaskModelEntry,
} from "@adt/types"
import {
  checkModelModalitySupport,
  reasoningEffortSupportFor,
  type ModelModalitySupport,
} from "@/api/provider-credentials"
import { useProviderCredentials } from "@/hooks/use-provider-credentials"
import { normalizeQualifiedModelInput } from "@/lib/model-id"
import { groupTaskModels, taskModelLabel, type TaskModelGroup } from "./taskModelGroups"
import type { TaskModelChange, TaskModelsState } from "./useTaskModels"

export type EffortDraft = ReasoningEffort | ""

export type EffortProblem = "unsupported-model" | "unsupported-effort" | null

export interface TaskEffortState {
  draft: EffortDraft
  support: ReasoningEffortSupport | null
  inherited: ReasoningEffort | undefined
  problem: EffortProblem
  /** A saved effort the task's model has no setting for: kept in the config, not applied. */
  notApplied: boolean
  isDirty: boolean
}

export interface TaskModelDrafts {
  tasks: TaskModelEntry[]
  groups: TaskModelGroup[]
  defaultModel: string
  draftOf: (id: string) => string
  inheritedOf: (id: string) => { model: string; source: InheritedModelSource }
  effectiveModelOf: (id: string) => string
  setDraft: (id: string, value: string) => void
  effortOf: (id: string) => TaskEffortState
  setEffort: (id: string, value: EffortDraft) => void
  defaultEffort: EffortDraft
  inheritedDefaultEffort: ReasoningEffort | undefined
  setDefaultEffort: (value: EffortDraft) => void
  isDefaultEffortDirty: boolean
  defaultModelEffortSupport: ReasoningEffortSupport | null
  /** The task's two Settings choice paths, on the global screen only (a book's
   * task pins are the book's own, saved with the book). */
  choicePathsOf: (task: TaskModelEntry) => { model: SettingsChoicePath; effort: SettingsChoicePath } | null
  /** Saved render-strategy choices whose strategy is not in the shipped config
   * (deleted, renamed or retyped): kept unapplied, each path resettable. On
   * the global screen only. */
  unavailable: UnavailableStrategyChoices[]
  labelOf: (task: TaskModelEntry) => string
  isCustom: (id: string) => boolean
  isDirty: (id: string) => boolean
  supportFor: (id: string) => ModelModalitySupport | null
  changes: TaskModelChange[]
  changeCount: number
  customCount: number
  hasUnsupported: boolean
  isLoading: boolean
  isError: boolean
  isSaving: boolean
  busy: boolean
  save: () => void
  discard: () => void
}

function savedModels(tasks: TaskModelEntry[]): Record<string, string> {
  return Object.fromEntries(tasks.map((task) => [task.id, task.model ?? ""]))
}

function savedEfforts(tasks: TaskModelEntry[]): Record<string, EffortDraft> {
  return Object.fromEntries(tasks.map((task) => [task.id, task.reasoningEffort ?? ""]))
}

export function useTaskModelDrafts(defaultModelDraft: string, taskModels: TaskModelsState): TaskModelDrafts {
  const { i18n } = useLingui()
  const { providers } = useProviderCredentials()
  const tasks = useMemo(() => taskModels.data?.tasks ?? [], [taskModels.data?.tasks])
  const savedDefaultEffort: EffortDraft = taskModels.data?.defaultReasoningEffort ?? ""
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [effortDrafts, setEffortDrafts] = useState<Record<string, EffortDraft>>({})
  const [defaultEffort, setDefaultEffort] = useState<EffortDraft>("")

  // A refetch after a conflict, reset or save elsewhere takes the server's
  // value only for a task whose draft still shows the last server value:
  // an edit is never replaced.
  const synced = useRef<{ models: Record<string, string>; efforts: Record<string, EffortDraft> } | null>(null)
  useEffect(() => {
    const previous = synced.current
    const models = savedModels(tasks)
    const efforts = savedEfforts(tasks)
    synced.current = { models, efforts }
    const keepEdits = <T,>(current: Record<string, T>, server: Record<string, T>, last: Record<string, T> | undefined) =>
      Object.fromEntries(Object.entries(server).map(([id, value]) =>
        [id, last && id in current && id in last && !Object.is(current[id], last[id]) ? current[id] : value]))
    setDrafts((current) => keepEdits(current, models, previous?.models))
    setEffortDrafts((current) => keepEdits(current, efforts, previous?.efforts))
  }, [tasks])

  // The default effort is a Settings model choice: a refetch after a conflict,
  // reset or save elsewhere never replaces an edit.
  const syncDefaultEffort = useServerSyncedDraft(defaultEffort, setDefaultEffort)
  useEffect(() => {
    syncDefaultEffort(savedDefaultEffort)
  }, [savedDefaultEffort, syncDefaultEffort])

  const groups = useMemo(() => groupTaskModels(tasks), [tasks])
  const defaultModel = normalizeQualifiedModelInput(defaultModelDraft) || taskModels.data?.defaultModel || ""
  const normalized = (id: string) => normalizeQualifiedModelInput(drafts[id] ?? "")
  const taskOf = (id: string) => tasks.find((task) => task.id === id)
  const platformTaskOf = (id: string) => taskModels.inherited?.tasks.find((task) => task.id === id)
  // A global OpenAI pin doesn't apply when this book's default LLM is another
  // provider's (the pipeline drops it the same way): show what will run. A
  // task model the user chose in Settings always applies, as in the pipeline.
  const userPinned = (id: string) => {
    const task = platformTaskOf(id)
    const choices = taskModels.inherited?.choices
    const entry = task?.kind === "step"
      ? choices?.tasks?.[task.configKey]?.model
      : task && choices?.strategies && Object.prototype.hasOwnProperty.call(choices.strategies, task.configKey)
        ? choices.strategies[task.configKey].model
        : undefined
    return !!entry && entry.state !== "absent" && entry.value !== null
  }
  const platformApplies = (id: string, model: string) => taskModelApplies(model, defaultModel) || userPinned(id)
  const platformModelOf = (id: string) => {
    const model = platformTaskOf(id)?.model
    return model && platformApplies(id, model) ? model : null
  }
  const inheritedDefaultEffort = taskModels.inherited?.defaultReasoningEffort ?? undefined
  const inheritedOf = (id: string): { model: string; source: InheritedModelSource } => {
    const task = taskOf(id)
    const platformModel = platformModelOf(id)
    if (platformModel) return { model: platformModel, source: { kind: "platform" } }
    return task
      ? resolveInheritedTaskModel(
          task,
          (sourceId) => normalized(sourceId) || platformModelOf(sourceId) || null,
          defaultModel,
        )
      : { model: defaultModel, source: { kind: "default" } }
  }
  const effectiveModelOf = (id: string) => normalized(id) || inheritedOf(id).model
  const isModelDirty = (id: string) => normalized(id) !== (taskOf(id)?.model ?? "")
  const isEffortDirty = (id: string) => (effortDrafts[id] ?? "") !== (taskOf(id)?.reasoningEffort ?? "")
  const isDirty = (id: string) => isModelDirty(id) || isEffortDirty(id)
  const supportFor = (id: string) => {
    const model = normalized(id)
    return providers.length > 0 && model
      ? checkModelModalitySupport(providers, model, "structured-text")
      : null
  }

  const effortOf = (id: string): TaskEffortState => {
    const draft = effortDrafts[id] ?? ""
    const support = providers.length > 0 ? reasoningEffortSupportFor(providers, effectiveModelOf(id)) : null
    const platformTask = platformTaskOf(id)
    // A pin that doesn't apply takes its effort with it, as when the pipeline drops it.
    const platformEffort =
      platformTask?.model && !platformApplies(id, platformTask.model) ? null : platformTask?.reasoningEffort
    const inheritedLevel = platformEffort ?? (defaultEffort || inheritedDefaultEffort)
    const inherited = fitReasoningEffort(support, inheritedLevel) ?? support?.default
    // A saved effort stays in the config when the task's model has no effort
    // setting: the pipeline ignores it there, and it applies again under a model
    // that has one. Only an effort being set now on such a model is a problem.
    const notApplied = providers.length > 0 && !support && draft !== "" && !isEffortDirty(id)
    const problem: EffortProblem =
      !draft || providers.length === 0 || notApplied
        ? null
        : !support
          ? "unsupported-model"
          : support.efforts.includes(draft)
            ? null
            : "unsupported-effort"
    return { draft, support, inherited, problem, notApplied, isDirty: isEffortDirty(id) }
  }

  const changes = tasks
    .filter((task) => isDirty(task.id))
    .map((task): TaskModelChange => ({
      id: task.id,
      ...(isModelDirty(task.id) ? { model: normalized(task.id) || null } : {}),
      ...(isEffortDirty(task.id) ? { reasoningEffort: effortDrafts[task.id] || null } : {}),
    }))
  const isDefaultEffortDirty = defaultEffort !== savedDefaultEffort

  return {
    tasks,
    groups,
    defaultModel,
    draftOf: (id) => drafts[id] ?? "",
    inheritedOf,
    effectiveModelOf,
    setDraft: (id, value) => setDrafts((current) => ({ ...current, [id]: value })),
    effortOf,
    setEffort: (id, value) => setEffortDrafts((current) => ({ ...current, [id]: value })),
    defaultEffort,
    inheritedDefaultEffort,
    setDefaultEffort,
    isDefaultEffortDirty,
    defaultModelEffortSupport: providers.length > 0 ? reasoningEffortSupportFor(providers, defaultModel) : null,
    choicePathsOf: (task) =>
      !taskModels.data?.choices
        ? null
        : task.kind === "step"
          ? { model: taskChoicePath(task.configKey, "model"), effort: taskChoicePath(task.configKey, "reasoning_effort") }
          : { model: { strategy: task.configKey, field: "model" }, effort: { strategy: task.configKey, field: "reasoning_effort" } },
    unavailable: taskModels.data?.choices ? taskModels.data.unavailableStrategies ?? [] : [],
    labelOf: (task) => taskModelLabel(task, i18n),
    isCustom: (id) => normalized(id).length > 0,
    isDirty,
    supportFor,
    changes,
    changeCount: changes.length + Number(isDefaultEffortDirty),
    customCount: tasks.filter((task) => normalized(task.id).length > 0).length,
    hasUnsupported: tasks.some((task) => supportFor(task.id)?.ok === false || effortOf(task.id).problem !== null),
    isLoading: taskModels.isLoading,
    isError: taskModels.isError,
    isSaving: taskModels.isSaving,
    busy: taskModels.isLoading || taskModels.isSaving,
    save: () =>
      taskModels.save({
        changes,
        ...(isDefaultEffortDirty ? { defaultReasoningEffort: defaultEffort || null } : {}),
      }),
    discard: () => {
      setDrafts(savedModels(tasks))
      setEffortDrafts(savedEfforts(tasks))
      setDefaultEffort(savedDefaultEffort)
    },
  }
}
