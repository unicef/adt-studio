import { useState, useEffect } from "react"
import { useLingui } from "@lingui/react/macro"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { DEFAULT_IMAGE_GENERATION_MODEL_ID, type StageName } from "@adt/types"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { api } from "@/api/client"
import { savePromptDraft, toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { InstructionView } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { useStageSettingsBar } from "@/hooks/use-stage-settings-bar"
import { useDirtyTabTracker } from "@/hooks/use-settings-dirty-tabs"
import { useBook } from "@/hooks/use-books"
import { useStepConfig } from "@/hooks/use-step-config"
import { normalizeLocale } from "@/lib/languages"
import { SpeechPromptsEditor } from "./components/SpeechPromptsEditor"
import { CoreTtsProfilesEditor } from "./components/CoreTtsProfilesEditor"
import { VoiceMappingsEditor } from "./components/VoiceMappingsEditor"
import { SelectImagesDialog } from "./components/SelectImagesDialog"
import { KeptLevel, LevelHeading, useVisitedLevels } from "./settings/parts"
import { TranslateOptions } from "./settings/TranslateOptions"
import { WhatToCheckLevel } from "./settings/WhatToCheckLevel"
import { MoreCheckSettingsLevel } from "./settings/MoreCheckSettingsLevel"
import { SpeechOptions } from "./settings/SpeechOptions"
import { VoicesLevel } from "./settings/VoicesLevel"
import { ServiceSettingsLevel } from "./settings/ServiceSettingsLevel"
import { useSpeechRouting } from "./settings/useSpeechRouting"
import {
  buildTranslationCheckConfig,
  defaultTranslationCheckDraft,
  loadTranslationCheckDraft,
  resolveTranslationReviewStyle,
  translationReviewStyleSettings,
  type TranslationCheckDraft,
  type TranslationReviewStyle,
} from "./settings/translationCheck"
import { buildSpeechConfig, emptySpeechDraft, loadSpeechDraft, type SpeechDraft } from "./settings/speechDraft"

/**
 * Settings of the Languages (`translate`) and Read aloud (`speech`) steps, inside the step
 * settings dialog. This component owns the drafts, dirty tracking and save; each level's UI
 * lives in `./settings/`. It stays mounted across levels, so drafts survive moving around.
 *
 * Levels — translate: general (options), what-to-check, more-check-settings,
 * core-tts-profiles, prompt, image-translation. speech: general (options), voices,
 * default-voices, service-settings, speech-prompts.
 */
export function LanguageSettings({ bookLabel, tab = "general", stageSlug = "translate" }: { bookLabel: string; headerTarget?: HTMLDivElement | null; tab?: string; stageSlug?: string }) {
  const isSpeechStage = stageSlug === "speech"
  const captionedImagesQuery = useQuery({
    queryKey: ["books", bookLabel, "captioned-images"],
    queryFn: () => api.listCaptionedImages(bookLabel),
    enabled: !isSpeechStage,
  })
  const { t } = useLingui()
  const { data: book } = useBook(bookLabel)
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()
  const queryClient = useQueryClient()
  const visited = useVisitedLevels(tab)

  const [outputLanguages, setOutputLanguages] = useState<Set<string>>(new Set())
  const [promptDraft, setPromptDraft] = useState<PromptDraft | null>(null)

  // Translation check (translation review)
  const [check, setCheck] = useState<TranslationCheckDraft>(defaultTranslationCheckDraft)

  // Image translation
  const [imageTranslationEnabled, setImageTranslationEnabled] = useState(false)
  const [imageModel, setImageModel] = useState("")
  const [selectedImageIds, setSelectedImageIds] = useState<string[]>([])
  const [imagePromptDraft, setImagePromptDraft] = useState<PromptDraft | null>(null)
  const [showImagePicker, setShowImagePicker] = useState(false)

  // Read aloud
  const [speech, setSpeech] = useState<SpeechDraft>(emptySpeechDraft)

  const { markedTabs, markTab, resetMarkedTabs } = useDirtyTabTracker()
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const markDirty = (field: string) => {
    setDirty((prev) => ({ ...prev, [field]: true }))
    markTab(tab)
  }

  const merged = activeConfigData?.merged as Record<string, unknown> | undefined
  const defaultImageGenerationModel =
    typeof merged?.default_image_generation_model === "string"
      ? merged.default_image_generation_model
      : DEFAULT_IMAGE_GENERATION_MODEL_ID
  const translation = useStepConfig(merged, "translation", markDirty)

  const configuredEditingLanguage = merged?.editing_language as string | undefined
  const bookLanguage = book?.languageCode ?? book?.metadata?.language_code ?? null
  const baseLanguage = normalizeLocale(configuredEditingLanguage ?? bookLanguage ?? "en")

  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    if (Array.isArray(m.output_languages)) {
      const normalized = (m.output_languages as string[]).map((code) => normalizeLocale(code))
      setOutputLanguages(new Set(normalized))
    }
    if (m.image_translation && typeof m.image_translation === "object") {
      const it = m.image_translation as Record<string, unknown>
      setImageTranslationEnabled(it.enabled === true)
      setImageModel(typeof it.image_model === "string" ? it.image_model : "")
      setSelectedImageIds(Array.isArray(it.selected_image_ids) ? (it.selected_image_ids as string[]) : [])
    } else {
      setImageTranslationEnabled(false)
      setImageModel("")
      setSelectedImageIds([])
    }
    setCheck(loadTranslationCheckDraft(m.translation_evaluation))
    setSpeech((previous) => loadSpeechDraft(previous, m.speech))
  }, [activeConfigData])

  const shouldWrite = (field: string) =>
    dirty[field] || (bookConfigData?.config && field in bookConfigData.config)

  /**
   * The book config to save. Each step writes only the keys it owns (the ones its
   * "Restore defaults" removes); the rest of the book config is kept as it is.
   */
  const buildOverrides = () => {
    const overrides: Record<string, unknown> = {}
    if (bookConfigData?.config) Object.assign(overrides, bookConfigData.config)

    if (isSpeechStage) {
      if (shouldWrite("speech")) {
        overrides.speech = buildSpeechConfig(speech, bookConfigData?.config?.speech, {
          writeVoice: dirty.speech_voice === true,
        })
      }
      return overrides
    }

    if (shouldWrite("translation")) {
      const existing = (bookConfigData?.config?.translation ?? {}) as Record<string, unknown>
      overrides.translation = { ...existing, ...translation.configOverrides }
    }
    if (shouldWrite("output_languages")) {
      const normalized = Array.from(outputLanguages).map((code) => normalizeLocale(code))
      overrides.output_languages = normalized.length > 0 ? normalized : undefined
    }
    if (shouldWrite("image_translation")) {
      // `model`/`max_retries` are inherited from the generic step config but the
      // image-translation runner ignores them (it uses `image_model`), so strip
      // them instead of persisting dead fields.
      const existing = { ...(bookConfigData?.config?.image_translation ?? {}) } as Record<string, unknown>
      delete existing.model
      delete existing.max_retries
      overrides.image_translation = {
        ...existing,
        enabled: imageTranslationEnabled,
        image_model: imageModel.trim() || undefined,
        selected_image_ids: selectedImageIds.length > 0 ? selectedImageIds : undefined,
      }
    }
    if (shouldWrite("translation_evaluation")) {
      overrides.translation_evaluation = buildTranslationCheckConfig(check, bookConfigData?.config?.translation_evaluation)
    }
    return overrides
  }

  const toggleLanguage = (code: string) => {
    const normalizedCode = normalizeLocale(code)
    // Don't add the base language — it's always included implicitly
    if (normalizedCode === baseLanguage) return
    setOutputLanguages((prev) => {
      const next = new Set(prev)
      if (next.has(normalizedCode)) next.delete(normalizedCode)
      else next.add(normalizedCode)
      return next
    })
    markDirty("output_languages")
  }

  const save = async () => {
    const promptSaves: Promise<unknown>[] = []
    if (promptDraft != null) {
      promptSaves.push(savePromptDraft(queryClient, "translation", bookLabel, promptDraft))
    }
    if (imagePromptDraft != null) {
      promptSaves.push(savePromptDraft(queryClient, "image_translation", bookLabel, imagePromptDraft))
    }
    if (promptSaves.length > 0) await Promise.all(promptSaves)

    await updateConfig.mutateAsync({ label: bookLabel, config: buildOverrides() })
    setDirty({})
    setPromptDraft(null)
    setImagePromptDraft(null)
    resetMarkedTabs()
  }

  const changeCheck = (change: Partial<TranslationCheckDraft>) => {
    setCheck((current) => ({ ...current, ...change }))
    markDirty("translation_evaluation")
  }
  const reviewStyle = resolveTranslationReviewStyle(check.strictness, check.severityThreshold)
  const setReviewStyle = (style: Exclude<TranslationReviewStyle, "custom">) => {
    const settings = translationReviewStyleSettings(style)
    changeCheck({ strictness: settings.strictness, severityThreshold: settings.severity })
  }

  const updateSpeech = (change: (draft: SpeechDraft) => Partial<SpeechDraft>) => {
    setSpeech((current) => ({ ...current, ...change(current) }))
    markDirty("speech")
  }
  const routing = useSpeechRouting({ draft: speech, update: updateSpeech, baseLanguage, outputLanguages })

  const dirtyTabs = [
    ...markedTabs,
    ...(promptDraft != null ? ["prompt"] : []),
    ...(imagePromptDraft != null ? ["image-translation"] : []),
  ].filter((tabKey, i, all) => all.indexOf(tabKey) === i)
  const incompleteSecondaryVoice =
    isSpeechStage && Object.values(speech.secondaryVoices).some((profile) => !profile.voice.trim())
  useStageSettingsBar({
    stage: stageSlug as StageName,
    bookLabel,
    // Every level of the dialog saves through the one footer.
    dirty: dirtyTabs.length > 0,
    dirtyTabs,
    saving: updateConfig.isPending,
    save,
    disabledReason: incompleteSecondaryVoice ? t`Select a second voice before saving` : undefined,
  })

  const stale = (() => {
    const available = captionedImagesQuery.data?.images
    if (!available || selectedImageIds.length === 0) return { count: 0, availableIds: null }
    const availableIds = new Set(available.map((img) => img.imageId))
    return { count: selectedImageIds.filter((id) => !availableIds.has(id)).length, availableIds }
  })()

  if (isSpeechStage) {
    return (
      <>
        {tab === "general" && (
          <SpeechOptions draft={speech} update={updateSpeech} languageCount={routing.allLanguages.length} />
        )}
        {tab === "voices" && (
          <VoicesLevel
            draft={speech}
            onDefaultVoiceChange={(defaultVoice) => {
              updateSpeech(() => ({ defaultVoice }))
              markDirty("speech_voice")
            }}
            routing={routing}
            baseLanguage={baseLanguage}
          />
        )}
        {tab === "service-settings" && <ServiceSettingsLevel draft={speech} update={updateSpeech} routing={routing} />}
        {visited.has("default-voices") && (
          <KeptLevel active={tab === "default-voices"}>
            {tab === "default-voices" && (
              <LevelHeading title={t`Default voice per language`} subtitle={t`Read aloud · Shared by every book`} />
            )}
            <VoiceMappingsEditor bookLabel={bookLabel} />
          </KeptLevel>
        )}
        {visited.has("speech-prompts") && (
          <KeptLevel active={tab === "speech-prompts"}>
            {tab === "speech-prompts" && (
              <LevelHeading title={t`Speaking style`} subtitle={t`Read aloud · AI instruction · Shared by every book`} />
            )}
            <SpeechPromptsEditor bookLabel={bookLabel} />
          </KeptLevel>
        )}
      </>
    )
  }

  return (
    <>
      {tab === "general" && (
        <TranslateOptions
          bookLabel={bookLabel}
          baseLanguage={baseLanguage}
          outputLanguages={outputLanguages}
          onToggleLanguage={toggleLanguage}
          check={check}
          onCheckChange={changeCheck}
          reviewStyle={reviewStyle}
          onReviewStyleChange={setReviewStyle}
          pictures={{
            enabled: imageTranslationEnabled,
            onEnabledChange: (value) => {
              setImageTranslationEnabled(value)
              markDirty("image_translation")
            },
            model: imageModel,
            onModelChange: (value) => {
              setImageModel(value)
              markDirty("image_translation")
            },
            defaultModel: defaultImageGenerationModel,
            selectedCount: selectedImageIds.length,
            staleCount: stale.count,
            onRemoveStale: () => {
              const availableIds = stale.availableIds
              if (!availableIds) return
              setSelectedImageIds((prev) => prev.filter((id) => availableIds.has(id)))
              markDirty("image_translation")
            },
            onChoose: () => setShowImagePicker(true),
          }}
          translationModel={translation.model}
          translationDraft={promptDraft}
          // The picture-translation instruction has no model of its own (the runner uses
          // `image_model`), so its Default/Edited pill reads the base prompt, like hideModel.
          pictureTranslationModel=""
          pictureTranslationDraft={imagePromptDraft}
        />
      )}

      {tab === "what-to-check" && (
        <WhatToCheckLevel
          issueTypes={check.issueTypes}
          onToggle={(issueType, checked) => {
            setCheck((current) => {
              const issueTypes = new Set(current.issueTypes)
              if (checked) issueTypes.add(issueType)
              else issueTypes.delete(issueType)
              return { ...current, issueTypes }
            })
            markDirty("translation_evaluation")
          }}
        />
      )}

      {tab === "more-check-settings" && <MoreCheckSettingsLevel check={check} onCheckChange={changeCheck} />}

      {visited.has("core-tts-profiles") && (
        <KeptLevel active={tab === "core-tts-profiles"}>
          {tab === "core-tts-profiles" && (
            <LevelHeading title={t`Text preparation`} subtitle={t`Languages · Read aloud · Shared by every book`} />
          )}
          <CoreTtsProfilesEditor bookLabel={bookLabel} />
        </KeptLevel>
      )}

      {tab === "prompt" && (
        <InstructionView
          name={t`Translation`}
          promptName="translation"
          bookLabel={bookLabel}
          title={t`Translation`}
          description={t`Translates each piece of text.`}
          draft={promptDraft}
          model={translation.model}
          onModelChange={translation.onModelChange}
          maxRetries={translation.maxRetries}
          onMaxRetriesChange={translation.onMaxRetriesChange}
          onContentChange={(content, modelId) => setPromptDraft(toPromptDraft(content, modelId))}
          enabled
        />
      )}

      {tab === "image-translation" && (
        <InstructionView
          name={t`Picture translation`}
          promptName="image_translation"
          bookLabel={bookLabel}
          title={t`Picture translation`}
          description={t`Rewrites the text inside a picture.`}
          draft={imagePromptDraft}
          hideModel
          onContentChange={(content, modelId) => setImagePromptDraft(toPromptDraft(content, modelId))}
          enabled
        />
      )}

      {showImagePicker && (
        <SelectImagesDialog
          bookLabel={bookLabel}
          initialSelected={selectedImageIds}
          contained
          onConfirm={(ids) => {
            setSelectedImageIds(ids)
            markDirty("image_translation")
            setShowImagePicker(false)
          }}
          onClose={() => setShowImagePicker(false)}
        />
      )}
    </>
  )
}
