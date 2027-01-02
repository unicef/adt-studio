import { useRef } from "react"
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import type { ModelChoicesSnapshot, SettingsChoicePath } from "@adt/types"
import { api, apiErrorCode } from "@/api/client"
import { toast } from "@/components/ui/sonner"

/** Settings → Models reads that carry the choices snapshot (SPEC-0011 S). */
export const MODEL_CHOICE_QUERY_KEYS = [
  ["model-choices"],
  ["default-model"],
  ["setup-assistant-model"],
  ["specialized-model-defaults"],
  ["task-models"],
] as const

/** After any save or reset every G1 read may show another revision. Other
 * reads that resolve these defaults refresh too. */
export function refreshModelChoiceReads(queryClient: QueryClient) {
  return Promise.all([
    ...MODEL_CHOICE_QUERY_KEYS.map((queryKey) => queryClient.invalidateQueries({ queryKey })),
    queryClient.invalidateQueries({ queryKey: ["global-config"] }),
    queryClient.invalidateQueries({ queryKey: ["debug", "config"] }),
    queryClient.invalidateQueries({ queryKey: ["providers"] }),
  ])
}

/** Whether a field, task path (`tasks.<id>.model|reasoning_effort`) or render
 * strategy path holds the user's choice rather than the shipped default. */
export function isChosen(choices: ModelChoicesSnapshot | undefined, field: SettingsChoicePath): boolean {
  if (!choices) return false
  if (typeof field !== "string") {
    const paths = choices.strategies && Object.prototype.hasOwnProperty.call(choices.strategies, field.strategy) ? choices.strategies[field.strategy] : undefined
    return !!paths && paths[field.field].state !== "absent"
  }
  const task = /^tasks\.([^.]+)\.(model|reasoning_effort)$/.exec(field)
  const entry = task
    ? choices.tasks?.[task[1]]?.[task[2] as "model" | "reasoning_effort"]
    : choices.fields[field as keyof ModelChoicesSnapshot["fields"]]
  return !!entry && entry.state !== "absent"
}

/** The message for a failed save or reset. Every one of them keeps the draft. */
export function useModelChoiceErrorMessage() {
  const { t } = useLingui()
  return (error: unknown, fallback: string): string => {
    switch (apiErrorCode(error)) {
      case "SETTINGS_CONFLICT":
        return t`These settings were changed in another window or app. Your changes are kept; review the current values and save again.`
      case "SETTINGS_BUSY":
        return t`Settings are being saved in another window or app. Your changes are kept; try again in a moment.`
      case "SETTINGS_OUTCOME_UNKNOWN":
        return t`It isn't certain the settings were saved. Your changes are kept; check the current values before saving again.`
      case "SETTINGS_NOT_SAVED":
        return t`The settings couldn't be saved. Your changes are kept.`
      case "SETTINGS_UNREADABLE":
        return t`Saved settings can't be read, so nothing was changed.`
      default:
        return error instanceof Error ? error.message : fallback
    }
  }
}

/**
 * Keep a draft across refetches: take the server's value only while the draft
 * still shows the last server value (nothing typed over it). A conflict,
 * reset or save elsewhere then updates a clean field and leaves an edited one.
 */
export function useServerSyncedDraft<T>(draft: T, setDraft: (value: T) => void) {
  const synced = useRef<{ value: T } | null>(null)
  return (server: T) => {
    const previous = synced.current
    synced.current = { value: server }
    if (!previous || Object.is(previous.value, draft)) {
      if (!Object.is(server, draft)) setDraft(server)
    }
  }
}

export interface ModelChoicesState {
  choices: ModelChoicesSnapshot | undefined
  isResetting: boolean
  reset: (fields: SettingsChoicePath[]) => void
}

/** The committed choices and the Reset action: the shipped defaults apply again.
 * With `removesOnly`, the fields have no shipped default to return to (an
 * unavailable render strategy), so the messages report a removal instead. */
export function useModelChoices({ removesOnly = false }: { removesOnly?: boolean } = {}): ModelChoicesState {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const errorMessage = useModelChoiceErrorMessage()
  const query = useQuery({ queryKey: ["model-choices"], queryFn: api.getModelChoices })
  const mutation = useMutation({
    mutationFn: (fields: SettingsChoicePath[]) => api.resetModelChoices(fields, query.data?.revision ?? 0),
    onSuccess: async (choices) => {
      queryClient.setQueryData(["model-choices"], choices)
      await refreshModelChoiceReads(queryClient)
      toast.success(removesOnly ? t`Saved choice removed.` : t`Shipped default restored.`)
    },
    onError: async (error) => {
      await refreshModelChoiceReads(queryClient)
      if (removesOnly) {
        const title = t`Unable to remove the saved choice.`
        const reason = errorMessage(error, title)
        toast.error(title, { description: reason === title ? undefined : reason })
        return
      }
      toast.error(errorMessage(error, t`Unable to restore the shipped default.`))
    },
  })
  return {
    choices: query.data,
    isResetting: mutation.isPending,
    reset: (fields) => {
      const chosen = fields.filter((field) => isChosen(query.data, field))
      if (chosen.length > 0) mutation.mutate(chosen)
    },
  }
}
