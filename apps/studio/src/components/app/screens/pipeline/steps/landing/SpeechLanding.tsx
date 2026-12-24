import { useState, useEffect, useMemo, type ReactNode } from "react"
import { Pencil, Settings2 } from "lucide-react"
import { Link } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { msg, select } from "@lingui/core/macro"
import { i18n as linguiI18n } from "@lingui/core"
import type { MessageDescriptor } from "@lingui/core"
import { cn } from "@/lib/utils"
import { StepLandingShell } from "./StepLandingShell"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { HEADER_BUTTON } from "../shared/headerButton"
import { CascadeWarning } from "@/components/pipeline/components/CascadeWarning"
import {
  SettingsCard,
  SettingsField,
} from "./ui/SettingsCard"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { highlightingGuide } from "./guides/content/speech"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useActiveConfig } from "@/hooks/use-debug"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useApiKey, useBookStructuredTextAvailability, useRejectedProvider, useWordHighlightingUnavailable } from "@/hooks/use-api-key"
import { useConnectProvider } from "@/hooks/use-connect-provider"
import { providerSelectKey } from "@/i18n/provider-select-key"
import { useBookConfig } from "@/hooks/use-book-config"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useConfigDraft, useSavedBefore } from "@/hooks/config-draft"
import { useWasWords } from "./ui/WasChip"
import { SpeechNrCanvas } from "./nr-canvas/stages/Speech"
import { useContentFlow, useFlowCopy } from "@/components/app/screens/pipeline/shared/contentFlow"
import { usePipelineNavigation } from "@/components/app/screens/pipeline/shared/usePipelineNavigation"
import { useStageRun } from "@/components/app/screens/pipeline/runs/useStageRun"
import { useStepPrereq } from "@/components/app/screens/pipeline/runs/useStepPrereq"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

type ProviderKey = "openai" | "azure" | "gemini" | "elevenlabs"

const PROVIDER_LABELS: Record<ProviderKey, MessageDescriptor> = {
  openai: msg`OpenAI`,
  azure: msg`Azure`,
  gemini: msg`Gemini`,
  elevenlabs: msg`ElevenLabs`,
}

const PROVIDER_HINTS: Record<ProviderKey, MessageDescriptor> = {
  openai: msg`Natural, expressive voices. Best general-purpose default.`,
  azure: msg`Wide multilingual coverage with neural voices for many locales.`,
  gemini: msg`Google's voices with strong intonation for narrative content.`,
  elevenlabs: msg`High-fidelity, expressive voices with fine-grained cloning support.`,
}

const SHOW_VOICES_ACCENTS_CARD = false

/** What stops Read aloud from running, most important first; only the first one is shown. */
type Blocker = "access" | "provider" | "languages" | null

const REASON_ACTION = cn(HEADER_BUTTON, "ml-2 inline-flex h-7 px-2.5 align-middle text-[12px] text-foreground")

export function SpeechLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const flow = useContentFlow(bookLabel)
  const flowCopy = useFlowCopy()
  const { t } = useLingui()
  const nav = usePipelineNavigation(bookLabel)
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey, hasApiKey, hasAzureKey, hasGeminiKey, hasElevenLabsKey } = useApiKey()
  const hasAi = useBookStructuredTextAvailability(bookLabel)
  const { isRunnable } = useStageRun(bookLabel, "speech")
  const prereq = useStepPrereq(bookLabel, "speech")
  const queueRun = useConsentedQueueRun()
  const status = useStageStatus("speech")
  const translateStatus = useStageStatus("translate")
  const translateReady = translateStatus.isCompleted

  const inSettings = useConfigDraft(bookLabel) !== null
  const savedBefore = useSavedBefore(bookLabel)
  const wasWords = useWasWords()
  const [wordHighlighting, setWordHighlighting] = useState(false)
  const [provider, setProvider] = useState<ProviderKey>("openai")
  // Word timings come from OpenAI: without its key the run highlights per sentence, whatever is saved.
  const wordHighlightingUnavailable = useWordHighlightingUnavailable()
  const effectiveWordHighlighting = wordHighlighting && !wordHighlightingUnavailable
  // A key that is there but refused by the provider: a warning, never a lock (develop's rule).
  // eslint-disable-next-line lingui/no-unlocalized-strings -- qualified model identifier, never rendered
  const providerRejected = useRejectedProvider("tts", `${provider}:default`, !!activeConfigData)
  const updateRejectedKey = useConnectProvider({ providerId: provider })
  const providerName = linguiI18n._(PROVIDER_LABELS[provider])
  const providerKey = providerSelectKey(provider)

  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    const speech = (m.speech ?? {}) as Record<string, unknown>
    if (typeof speech.word_highlighting === "boolean") {
      setWordHighlighting(speech.word_highlighting)
    }
    if (
      speech.default_provider === "openai" ||
      speech.default_provider === "azure" ||
      speech.default_provider === "gemini" ||
      speech.default_provider === "elevenlabs"
    ) {
      setProvider(speech.default_provider)
    }
  }, [activeConfigData])

  const persistSpeech = (patch: Record<string, unknown>) => {
    const existing = (bookConfigData?.config?.speech ?? {}) as Record<
      string,
      unknown
    >
    persist({ speech: { ...existing, ...patch } })
  }

  const handleHighlightingToggle = (next: boolean) => {
    setWordHighlighting(next)
    persistSpeech({ word_highlighting: next })
  }

  const handleProviderChange = (value: ProviderKey) => {
    setProvider(value)
    persistSpeech({ default_provider: value })
  }

  const providerKeyAvailable: Record<ProviderKey, boolean> = {
    openai: hasApiKey,
    azure: hasAzureKey,
    gemini: hasGeminiKey,
    elevenlabs: hasElevenLabsKey,
  }

  const providerOptions = useMemo(
    () => {
      const disabledHint = t`Set up this provider in Book settings first.`
      return [
        {
          value: "openai" as const,
          label: linguiI18n._(PROVIDER_LABELS.openai),
          disabled: !hasApiKey,
          disabledHint,
        },
        {
          value: "azure" as const,
          label: linguiI18n._(PROVIDER_LABELS.azure),
          disabled: !hasAzureKey,
          disabledHint,
        },
        {
          value: "gemini" as const,
          label: linguiI18n._(PROVIDER_LABELS.gemini),
          disabled: !hasGeminiKey,
          disabledHint,
        },
        {
          value: "elevenlabs" as const,
          label: linguiI18n._(PROVIDER_LABELS.elevenlabs),
          disabled: !hasElevenLabsKey,
          disabledHint,
        },
      ]
    },
    [t, hasApiKey, hasAzureKey, hasGeminiKey, hasElevenLabsKey],
  )

  const selectedProviderKeyMissing = !providerKeyAvailable[provider]
  const usableProviderCount = providerOptions.filter((option) => !option.disabled).length
  // The provider picker is a real choice only with more than one usable provider, or when the saved one
  // isn't set up but another is. A refused key is said here too.
  const showProviderPicker = inSettings || !!providerRejected || usableProviderCount > 1 || (selectedProviderKeyMissing && usableProviderCount > 0)

  const providerBefore = providerOptions.find((option) => option.value === savedBefore("speech.default_provider")?.value)?.label

  const blocker: Blocker =
    !hasAi || usableProviderCount === 0
      ? "access"
      : selectedProviderKeyMissing
        ? "provider"
        : !translateReady
          ? "languages"
          : null

  // The shell adds its own "Set up AI access" button under the run button in this case; don't repeat it.
  const shellShowsAiLink = isRunnable && !hasAi && prereq.isMet

  const disabledReason =
    blocker === "access" ? (
      <>
        <Trans>Set up AI access to create audio.</Trans>
        {!shellShowsAiLink && (
          <button type="button" onClick={() => nav.openBookSettings("models")} className={REASON_ACTION}>
            <Trans>Set up AI access</Trans>
          </button>
        )}
      </>
    ) : blocker === "provider" ? (
      <Trans>Choose a voice provider that is set up.</Trans>
    ) : blocker === "languages" ? (
      <>
        <Trans>Run Languages first — Read aloud reads the text it prepares.</Trans>
        <button type="button" onClick={() => nav.openStep("translate")} className={REASON_ACTION}>
          <Trans>Open Languages</Trans>
        </button>
      </>
    ) : undefined

  const handleRun = () => {
    if (blocker || status.isRunning) return
    void queueRun({ fromStage: "speech", toStage: "speech", apiKey })
  }

  const highlightingOptions = useMemo(
    () => [
      { value: "sentence" as const, label: t`Per sentence`, describedBy: guideTextId(highlightingGuide, "sentence") },
      {
        value: "word" as const,
        label: t`Per word`,
        disabled: wordHighlightingUnavailable,
        // The guide beside the setting says why it is unavailable.
        describedBy: guideTextId(highlightingGuide, "word"),
      },
    ],
    [t, wordHighlightingUnavailable],
  )
  const wordsBefore = savedBefore("speech.word_highlighting")
  const wordsNameBefore = wordsBefore && highlightingOptions.find((option) => option.value === (wordsBefore.value === true ? "word" : "sentence"))?.label
  const highlightingBefore = wordsNameBefore && wasWords.was(wordsNameBefore)

  return (
    <StepLandingShell
      title={<Trans>Read aloud</Trans>}
      description={<Trans>Choose how the words light up while they're read.</Trans>}
      notice={status.hasError ? <RunErrorNotice label={bookLabel} stage="speech" /> : undefined}
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="speech"
      runWarning={
        flow.unfinished.length > 0
          ? { title: flowCopy.warningTitle, description: flowCopy.warningBody(flow.unfinished), confirmLabel: <Trans>Create anyway</Trans> }
          : null
      }
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={blocker != null}
      disabledReason={disabledReason}
      rerunLabel={<Trans>Re-run</Trans>}
      onRun={handleRun}
      canvas={
        <SpeechNrCanvas bookLabel={bookLabel} concept="a" wordHighlighting={effectiveWordHighlighting} waitingForLanguages={!translateReady} />
      }
    >

      {translateReady && <CascadeWarning stageSlug="speech" />}

      {showProviderPicker && (
        <SettingsCard>
          <SettingsField
            label={<Trans>Voice provider</Trans>}
            was={providerBefore && wasWords.was(providerBefore)}
            hint={
              selectedProviderKeyMissing ? undefined : providerRejected ? (
                <span className="text-red-700 dark:text-red-300">
                  {/* `select` lets translations pick the article for the name (pt-BR: "a OpenAI", "o Azure"). */}
                  {t({ comment: "providerKey: openai, anthropic, google, gemini, azure, elevenlabs, custom, ollama, codex, claude_agent. Use it to pick a gendered article.", message: `${select(providerKey, { other: `${providerName} rejected the saved API key, so speech will fail. Update it in Settings → AI providers.` })}` })}{" "}
                  <button type="button" onClick={updateRejectedKey} className="font-medium underline underline-offset-2 hover:text-red-800 dark:hover:text-red-200">
                    <Trans>Update key</Trans>
                  </button>
                </span>
              ) : (
                linguiI18n._(PROVIDER_HINTS[provider])
              )
            }
          >
            <SegmentedControl
              options={providerOptions}
              value={provider}
              onValueChange={handleProviderChange}
            />
          </SettingsField>
        </SettingsCard>
      )}

      <SettingsCard>
        <SettingGuide guide={highlightingGuide} value={effectiveWordHighlighting ? "word" : "sentence"} unavailable={wordHighlightingUnavailable ? { word: <Trans>Needs an OpenAI API key. Add one in Settings → AI providers.</Trans> } : undefined}>
          <SettingsField
            label={<Trans>Highlighting</Trans>}
            was={highlightingBefore}
            hint={
              effectiveWordHighlighting ? (
                <Trans>
                  Highlights each word as it is read. Takes a little longer to
                  create.
                </Trans>
              ) : (
                <Trans>Highlights the sentence being read.</Trans>
              )
            }
          >
            <SegmentedControl
              options={highlightingOptions}
              value={effectiveWordHighlighting ? "word" : "sentence"}
              onValueChange={(value) =>
                handleHighlightingToggle(value === "word")
              }
            />
          </SettingsField>
        </SettingGuide>
      </SettingsCard>

      {SHOW_VOICES_ACCENTS_CARD && (
        <SettingsCard>
          <SettingsField
            label={<Trans>Voices and accents</Trans>}
            hint={
              <Trans>
                Pick which voice each language uses for narration, including
                regional accents.
              </Trans>
            }
          >
            <Link
              to="/pipeline/$label/$step/settings/$tab"
              params={{ label: bookLabel, step: "speech", tab: "general" }}
              className="group flex w-full items-center gap-3 rounded-md border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-border hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-ring/40"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-rose-100 text-rose-700">
                <Settings2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              </span>
              <span className="flex-1 text-[13px] font-medium text-foreground">
                <Trans>Configure voices and accents</Trans>
              </span>
              <Pencil
                className="h-3.5 w-3.5 text-muted-foreground transition-colors group-hover:text-foreground"
                strokeWidth={2}
                aria-hidden
              />
            </Link>
          </SettingsField>
        </SettingsCard>
      )}
    </StepLandingShell>
  )
}
