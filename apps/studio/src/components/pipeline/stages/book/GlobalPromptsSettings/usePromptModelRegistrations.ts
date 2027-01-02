import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { SettingsHistoryCopy } from "@adt/types"
import { api, ApiError, apiErrorCode, type PromptModelsResponse } from "@/api/client"
import { useModelChoiceErrorMessage } from "@/components/app/screens/settings/modelChoices"

const QUERY_KEY = ["prompt-models"]
const NO_MODELS: string[] = []

/** Saves the list without the model, with the revision checked before the
 * prompts were reset. `resetPrompts` only names them if that save fails. */
export type PromptModelRemoval = (resetPrompts: string[]) => Promise<void>

export interface PromptModelRegistrations {
  /** The last loaded answer; undefined while the list is unknown. */
  data: PromptModelsResponse | undefined
  models: string[]
  isLoading: boolean
  /** The history copy that stops every save until the user moves it. */
  historyCopy: SettingsHistoryCopy | null
  loadError: Error | null
  reload: () => Promise<unknown>
  /** Add a model to the list; a model already listed needs no save. Throws a
   * message to show. */
  register: (modelId: string) => Promise<void>
  /** Re-read the list before anything is reset. Null when the model is not
   * listed, so no save is needed. Throws when the list on screen is not current. */
  prepareRemoval: (modelId: string) => Promise<PromptModelRemoval | null>
  /** Set up this books folder again, after that failed at start. */
  initialize: () => Promise<void>
  /** Settle the changed `.models.json` the user was shown. */
  settle: (action: "keep-current" | "use-other") => Promise<void>
}

/**
 * The custom prompt models (SPEC-0011 S). A save sends the list and revision of
 * one loaded answer; a refused save refreshes the list and is never retried or
 * rebased here, so the user decides again on what is really saved.
 */
export function usePromptModelRegistrations(): PromptModelRegistrations {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const settingsErrorMessage = useModelChoiceErrorMessage()
  const query = useQuery({ queryKey: QUERY_KEY, queryFn: api.listPromptModels })
  const data = query.data
  const [historyCopy, setHistoryCopy] = useState<SettingsHistoryCopy | null>(null)
  const reload = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY })

  const messageFor = (error: unknown, fallback: string): string => {
    switch (apiErrorCode(error)) {
      case "SETTINGS_REVISION_REQUIRED":
      case "SETTINGS_ROOT_UNAVAILABLE":
        return t`Custom models aren't set up for this books folder, so the list can't be saved. Retry the setup in Settings → Prompts.`
      case "SETTINGS_NOT_SAVED":
        // The existing list was recorded first, so "nothing changed" is not true.
        if (error instanceof ApiError && (error.details as { registrations?: unknown } | undefined)?.registrations) {
          return t`Your new list of custom models wasn't saved. The existing list is still used and was recorded.`
        }
        return settingsErrorMessage(error, fallback)
      default:
        return settingsErrorMessage(error, fallback)
    }
  }

  /** Keep the recovery steps on screen until a save works. */
  const noteHistoryCopy = (error: unknown) => {
    const found = SettingsHistoryCopy.safeParse(error instanceof ApiError ? (error.details as { historyCopy?: unknown } | undefined)?.historyCopy : undefined)
    if (found.success) setHistoryCopy(found.data)
  }

  const apply = async (request: () => Promise<PromptModelsResponse>, fallback: string) => {
    try {
      queryClient.setQueryData(QUERY_KEY, await request())
      setHistoryCopy(null)
    } catch (error) {
      noteHistoryCopy(error)
      await reload()
      throw new Error(messageFor(error, fallback), { cause: error })
    }
  }

  const loaded = (): { models: string[]; revision: string } => {
    if (!data || query.isError) throw new Error(t`The list of custom models hasn't loaded. Reload it and try again.`)
    if (data.registrationRevision === null) {
      throw new Error(t`Custom models aren't set up for this books folder, so the list can't be saved. Retry the setup in Settings → Prompts.`)
    }
    return { models: data.models, revision: data.registrationRevision }
  }

  return {
    data: query.isError ? undefined : data,
    models: data?.models ?? NO_MODELS,
    isLoading: query.isLoading,
    historyCopy,
    loadError: query.error,
    reload,
    register: async (modelId) => {
      if (data && !query.isError && data.models.includes(modelId)) return
      const { models, revision } = loaded()
      await apply(
        () => api.updatePromptModels([...models, modelId].sort((a, b) => a.localeCompare(b)), revision),
        t`Unable to save the custom model.`,
      )
    },
    prepareRemoval: async (modelId) => {
      let current: PromptModelsResponse
      try {
        current = await api.listPromptModels()
      } catch (error) {
        await reload()
        throw new Error(messageFor(error, t`The list of custom models couldn't be read, so nothing was deleted.`), { cause: error })
      }
      queryClient.setQueryData(QUERY_KEY, current)
      if (!current.models.includes(modelId)) return null
      const revision = current.registrationRevision
      if (revision === null) {
        throw new Error(t`Custom models aren't set up for this books folder, so nothing was deleted. Retry the setup in Settings → Prompts.`)
      }
      if (revision !== data?.registrationRevision) {
        throw new Error(t`The list of custom models was changed in another window or app, so nothing was deleted. Review the current list and try again.`)
      }
      return async (resetPrompts) => {
        try {
          const saved = await api.updatePromptModels(current.models.filter((model) => model !== modelId), revision)
          queryClient.setQueryData(QUERY_KEY, saved)
          setHistoryCopy(null)
        } catch (error) {
          noteHistoryCopy(error)
          // The prompts were reset even though the list was not saved.
          await Promise.all([
            reload(),
            queryClient.invalidateQueries({ queryKey: ["prompts"] }),
            queryClient.invalidateQueries({ queryKey: ["prompt-versions"] }),
          ])
          const names = resetPrompts.join(", ")
          const reason = messageFor(error, t`Unable to save the list of custom models.`)
          if (apiErrorCode(error) === "SETTINGS_OUTCOME_UNKNOWN") {
            throw new Error(names
              ? t`These prompts were reset: ${names}. It isn't certain that ${modelId} was removed from the list; check the current list.`
              : t`It isn't certain that ${modelId} was removed from the list; check the current list.`, { cause: error })
          }
          throw new Error(names
            ? t`These prompts were reset: ${names}. ${modelId} is still in the list of custom models. ${reason}`
            : t`${modelId} is still in the list of custom models. ${reason}`, { cause: error })
        }
      }
    },
    initialize: async () => {
      let result: PromptModelsResponse
      try {
        result = await api.initializePromptModels()
      } catch (error) {
        await reload()
        throw new Error(apiErrorCode(error) === "SETTINGS_BUSY"
          ? settingsErrorMessage(error, "")
          : t`The setup of custom models failed again.`, { cause: error })
      }
      queryClient.setQueryData(QUERY_KEY, result)
      if (result.initialization) throw new Error(t`The setup of custom models is still not complete.`)
    },
    settle: async (action) => {
      const { models, revision } = loaded()
      const change = data?.legacyChange
      if (!change || !("sha256" in change)) return
      const next = action === "use-other" && change.status === "changed" ? change.models : models
      await apply(
        () => api.updatePromptModels(next, revision, { settleLegacy: change.sha256, legacyAction: action }),
        t`Unable to save the list of custom models.`,
      )
    },
  }
}
