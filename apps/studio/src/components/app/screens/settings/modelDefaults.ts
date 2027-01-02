import { useEffect, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import {
  DEFAULT_IMAGE_GENERATION_MODEL_ID,
  DEFAULT_OPENAI_TTS_MODEL_ID,
} from "@adt/types"
import { api } from "@/api/client"
import { checkModelModalitySupport, type ModelModalitySupport } from "@/api/provider-credentials"
import { LLM_MODEL_GROUPS, type ModelGroup } from "@/components/pipeline/components/ModelSelect"
import {
  DEFAULT_MODEL,
  mergePromptModelGroups,
  normalizePromptModelInput,
  promptExistsForModel,
} from "@/components/pipeline/stages/book/GlobalPromptsSettings/promptSettings"
import { promptModelForSelectedModel } from "@/components/pipeline/components/PromptViewer/promptModel"
import { toast } from "@/components/ui/sonner"
import { useDiscoveredModelIds } from "@/hooks/use-discovered-models"
import { useProviderCredentials } from "@/hooks/use-provider-credentials"
import { normalizeQualifiedModelInput } from "@/lib/model-id"
import { isChosen, refreshModelChoiceReads, useModelChoiceErrorMessage, useServerSyncedDraft } from "./modelChoices"

export { DEFAULT_MODEL }

export function normalizeSpeechModelInput(value: string): string {
  return value.trim().replace(/^openai:/i, "").toLowerCase()
}

export interface DefaultLlmSetting {
  draft: string
  placeholder: string
  setDraft: (value: string) => void
  savedModel: string
  modelGroups: ModelGroup[]
  isDirty: boolean
  isLoading: boolean
  isError: boolean
  isSaving: boolean
  showPromptWarning: boolean
  /** Advisory manifest check for the drafted model; null until `/providers` resolves. */
  support: ModelModalitySupport | null
  /** The saved value is the user's choice, not the shipped default. Set only
   * on the global Settings screen, where it can be reset. */
  chosen?: boolean
  save: () => void
  discard: () => void
}

export function useDefaultLlmSetting(): DefaultLlmSetting {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const { providers } = useProviderCredentials()
  const discoveredModelIds = useDiscoveredModelIds("structured-text")
  const [draft, setDraft] = useState(DEFAULT_MODEL)

  const defaultModelQuery = useQuery({
    queryKey: ["default-model"],
    queryFn: api.getDefaultModel,
  })
  const promptModelsQuery = useQuery({
    queryKey: ["prompt-models"],
    queryFn: api.listPromptModels,
  })
  const promptListQuery = useQuery({
    queryKey: ["prompts"],
    queryFn: api.listPrompts,
  })

  const savedModel = defaultModelQuery.data?.model ?? DEFAULT_MODEL
  const errorMessage = useModelChoiceErrorMessage()
  const syncDraft = useServerSyncedDraft(draft, setDraft)

  // A refetch after a conflict, reset or save elsewhere never replaces an edit.
  useEffect(() => {
    if (defaultModelQuery.data?.model) syncDraft(defaultModelQuery.data.model)
  }, [defaultModelQuery.data?.model, syncDraft])

  const modelGroups = useMemo(
    () =>
      mergePromptModelGroups(LLM_MODEL_GROUPS, [
        ...(promptModelsQuery.data?.models ?? []),
        ...discoveredModelIds,
        savedModel,
      ]),
    [promptModelsQuery.data?.models, discoveredModelIds, savedModel],
  )

  const mutation = useMutation({
    mutationFn: () => {
      const model = normalizeQualifiedModelInput(draft)
      if (!model) throw new Error(t`Enter a model id.`)
      return api.updateDefaultModel(model, defaultModelQuery.data?.choices.revision ?? 0)
    },
    onSuccess: async (saved) => {
      setDraft(saved.model)
      queryClient.setQueryData(["default-model"], saved)
      await Promise.all([
        refreshModelChoiceReads(queryClient),
        queryClient.invalidateQueries({ queryKey: ["prompts"] }),
      ])
      toast.success(t`Default LLM updated.`)
    },
    onError: async (error) => {
      // The draft stays; the committed value is re-read beside it.
      await refreshModelChoiceReads(queryClient)
      toast.error(errorMessage(error, t`Unable to update the default LLM.`))
    },
  })

  const promptModels = promptModelsQuery.data?.models ?? []
  const savedModelRequiresPrompts = promptModelForSelectedModel(savedModel) != null
  // Tuned prompts exist when they were generated for the model (listed in
  // the custom prompt models) or ship as a model folder, like the built-in Sol variants.
  const hasPromptsForSavedModel = promptModels.some(
    (model) => normalizePromptModelInput(model) === normalizePromptModelInput(savedModel),
  ) || (promptListQuery.data?.prompts ?? []).some(
    (prompt) => promptExistsForModel(prompt, savedModel),
  )
  const promptsLoaded = promptModelsQuery.isSuccess && promptListQuery.isSuccess

  const normalizedDraft = normalizeQualifiedModelInput(draft)
  const support =
    providers.length > 0 && normalizedDraft
      ? checkModelModalitySupport(providers, normalizedDraft, "structured-text")
      : null

  return {
    draft,
    placeholder: DEFAULT_MODEL,
    setDraft,
    savedModel,
    modelGroups,
    isDirty: normalizedDraft.length > 0 && normalizedDraft !== savedModel,
    isLoading: defaultModelQuery.isLoading || promptModelsQuery.isLoading,
    isError: defaultModelQuery.isError,
    isSaving: mutation.isPending,
    showPromptWarning:
      promptsLoaded &&
      savedModel !== DEFAULT_MODEL &&
      savedModelRequiresPrompts &&
      !hasPromptsForSavedModel,
    support,
    chosen: isChosen(defaultModelQuery.data?.choices, "default_model"),
    save: () => mutation.mutate(),
    discard: () => setDraft(savedModel),
  }
}

export interface SpecializedDefaults {
  imageDraft: string
  imagePlaceholder: string
  setImageDraft: (value: string) => void
  speechDraft: string
  speechPlaceholder: string
  setSpeechDraft: (value: string) => void
  isDirty: boolean
  changeCount: number
  isLoading: boolean
  isError: boolean
  isSaving: boolean
  /** Advisory manifest check for the drafted image model; null until `/providers` resolves. */
  imageSupport: ModelModalitySupport | null
  /** Each saved value is the user's choice, not the shipped default. Set only
   * on the global Settings screen, where it can be reset. */
  imageChosen?: boolean
  speechChosen?: boolean
  save: () => void
  discard: () => void
}

export function useSpecializedDefaults(): SpecializedDefaults {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const { providers } = useProviderCredentials()
  const [imageDraft, setImageDraft] = useState(DEFAULT_IMAGE_GENERATION_MODEL_ID)
  const [speechDraft, setSpeechDraft] = useState(DEFAULT_OPENAI_TTS_MODEL_ID)

  const query = useQuery({
    queryKey: ["specialized-model-defaults"],
    queryFn: api.getSpecializedModelDefaults,
  })
  const errorMessage = useModelChoiceErrorMessage()
  const syncImageDraft = useServerSyncedDraft(imageDraft, setImageDraft)
  const syncSpeechDraft = useServerSyncedDraft(speechDraft, setSpeechDraft)

  // A refetch after a conflict, reset or save elsewhere never replaces an edit.
  useEffect(() => {
    if (query.data) syncImageDraft(query.data.imageGeneration)
  }, [query.data, syncImageDraft])
  useEffect(() => {
    if (query.data) syncSpeechDraft(query.data.speechGeneration)
  }, [query.data, syncSpeechDraft])

  const mutation = useMutation({
    mutationFn: () => {
      const imageGeneration = normalizeQualifiedModelInput(imageDraft)
      const speechGeneration = normalizeSpeechModelInput(speechDraft)
      if (!imageGeneration || !speechGeneration) {
        throw new Error(t`Enter a model id for each task.`)
      }
      // Only an edited model becomes a choice; the other keeps its state.
      return api.updateSpecializedModelDefaults(
        {
          ...(imageGeneration !== saved.imageGeneration ? { imageGeneration } : {}),
          ...(speechGeneration !== saved.speechGeneration ? { speechGeneration } : {}),
        },
        query.data?.choices.revision ?? 0,
      )
    },
    onSuccess: async (result) => {
      setImageDraft(result.imageGeneration)
      setSpeechDraft(result.speechGeneration)
      queryClient.setQueryData(["specialized-model-defaults"], result)
      await refreshModelChoiceReads(queryClient)
      toast.success(t`Task-specific model defaults updated.`)
    },
    onError: async (error) => {
      await refreshModelChoiceReads(queryClient)
      toast.error(errorMessage(error, t`Unable to update the task-specific model defaults.`))
    },
  })

  const saved = query.data ?? {
    imageGeneration: DEFAULT_IMAGE_GENERATION_MODEL_ID,
    speechGeneration: DEFAULT_OPENAI_TTS_MODEL_ID,
  }

  const normalizedImageDraft = normalizeQualifiedModelInput(imageDraft)
  const imageSupport =
    providers.length > 0 && normalizedImageDraft
      ? checkModelModalitySupport(providers, normalizedImageDraft, "image")
      : null

  const changeCount =
    Number(normalizedImageDraft !== saved.imageGeneration) +
    Number(normalizeSpeechModelInput(speechDraft) !== saved.speechGeneration)

  return {
    imageDraft,
    imagePlaceholder: DEFAULT_IMAGE_GENERATION_MODEL_ID,
    setImageDraft,
    speechDraft,
    speechPlaceholder: DEFAULT_OPENAI_TTS_MODEL_ID,
    setSpeechDraft,
    isDirty: changeCount > 0,
    changeCount,
    isLoading: query.isLoading,
    isError: query.isError,
    isSaving: mutation.isPending,
    imageSupport,
    imageChosen: isChosen(query.data?.choices, "default_image_generation_model"),
    speechChosen: isChosen(query.data?.choices, "default_speech_generation_model"),
    save: () => mutation.mutate(),
    discard: () => {
      setImageDraft(saved.imageGeneration)
      setSpeechDraft(saved.speechGeneration)
    },
  }
}
