import { useState, useEffect, useId, useRef, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { AlertCircle, Images, Pencil, X } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { StepLandingShell } from "./StepLandingShell"
import { useLandingRunGate } from "./useLandingRunGate"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { PrereqGuard } from "@/components/pipeline/components/PrereqGuard"
import {
  FixedLayoutWarningBanner,
  FixedLayoutWarningTitle,
  FixedLayoutExtraLanguagesDescription,
} from "@/components/pipeline/components/FixedLayoutWarning"
import {
  SettingsCard,
  SettingsField,
} from "./ui/SettingsCard"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { languagesGuide, numbersGuide, pictureTextGuide } from "./guides/content/translate"
import { LanguagePicker } from "@/components/LanguagePicker"
import { Switch } from "@/components/ui/switch"
import { useActiveConfig } from "@/hooks/use-debug"
import { useIsFixedLayout } from "@/hooks/use-fixed-layout"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useApiKey } from "@/hooks/use-api-key"
import { useBookConfig } from "@/hooks/use-book-config"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useConfigDraft, useSavedBefore } from "@/hooks/config-draft"
import { useWasWords, WasChip } from "./ui/WasChip"
import { useBook } from "@/hooks/use-books"
import { normalizeLocale } from "@/lib/languages"
import { reconcileSourceOutputLanguage } from "@/components/pipeline/stages/languages/lib/translations-view-state"
import { prefersReducedMotion } from "@/lib/utils"
import { displayLang } from "@/components/pipeline/stages/languages/lib/display-lang"
import { SelectImagesDialog } from "@/components/pipeline/stages/languages/components/SelectImagesDialog"
import { useContentFlow, useFlowCopy } from "@/components/app/screens/pipeline/shared/contentFlow"
import { LanguageNrCanvas } from "./nr-canvas/stages/Language"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

const viewTransitionNameFor = (code: string) => `lang-chip-${code.replace(/[^a-zA-Z0-9_-]/g, "_")}`

export function LanguageLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { t } = useLingui()
  const flow = useContentFlow(bookLabel)
  const flowCopy = useFlowCopy()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const { data: book } = useBook(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const queueRun = useConsentedQueueRun()
  const status = useStageStatus("translate")
  const storyboardStatus = useStageStatus("storyboard")
  const storyboardReady = storyboardStatus.isCompleted
  const captionsStatus = useStageStatus("captions")
  const captionsReady = captionsStatus.isCompleted
  const isFixedLayout = useIsFixedLayout(bookLabel)

  const [outputLanguages, setOutputLanguages] = useState<Set<string>>(new Set())
  const [textNormalizationEnabled, setTextNormalizationEnabled] = useState(true)
  const [selectedImageIds, setSelectedImageIds] = useState<string[]>([])
  const [imageDialogOpen, setImageDialogOpen] = useState(false)
  const inSettings = useConfigDraft(bookLabel) !== null
  const savedBefore = useSavedBefore(bookLabel)
  const wasWords = useWasWords()
  const seededRef = useRef(false)
  const pickerInputId = useId()
  const chipRemoveRefs = useRef(new Map<string, HTMLButtonElement>())
  // Where focus goes once a removed chip is gone: the next chip, else the previous, else the
  // picker's search field (`code: null`).
  const pendingFocusRef = useRef<{ code: string | null } | null>(null)

  useEffect(() => {
    const target = pendingFocusRef.current
    if (!target) return
    pendingFocusRef.current = null
    const el =
      target.code === null
        ? document.getElementById(pickerInputId)
        : chipRemoveRefs.current.get(target.code)
    el?.focus()
  }, [outputLanguages, pickerInputId])

  const configuredEditingLanguage =
    typeof activeConfigData?.merged?.editing_language === "string"
      ? (activeConfigData.merged.editing_language as string)
      : null
  const bookLanguage = book?.languageCode ?? book?.metadata?.language_code ?? null
  const baseLanguage = normalizeLocale(
    configuredEditingLanguage ?? bookLanguage ?? "en",
  )

  // Studio has no switch for it, but `core_tts.latex_to_speech` can still be turned off in config.yaml (as develop).
  const mathReadAloudEnabled =
    (activeConfigData?.merged?.core_tts as { latex_to_speech?: unknown } | undefined)?.latex_to_speech !== false

  useEffect(() => {
    if (!activeConfigData || !book) return
    const m = activeConfigData.merged as Record<string, unknown>
    const existing = Array.isArray(m.output_languages)
      ? (m.output_languages as string[]).map((code) => normalizeLocale(code))
      : []

    if (!seededRef.current) {
      seededRef.current = true
      const reconciled = reconcileSourceOutputLanguage(existing, baseLanguage)
      setOutputLanguages(new Set(reconciled))
      const changed =
        reconciled.length !== existing.length ||
        reconciled.some((code) => !existing.includes(code)) ||
        existing.some((code) => !reconciled.includes(code))
      // Opening Settings changes nothing by itself.
      if (changed && !inSettings) persist({ output_languages: reconciled })
    }

    if (m.image_translation && typeof m.image_translation === "object") {
      const it = m.image_translation as Record<string, unknown>
      if (Array.isArray(it.selected_image_ids)) {
        setSelectedImageIds(it.selected_image_ids as string[])
      }
    }
    if (m.core_tts && typeof m.core_tts === "object") {
      const coreTts = m.core_tts as Record<string, unknown>
      setTextNormalizationEnabled(coreTts.language_normalization !== false)
    } else {
      setTextNormalizationEnabled(true)
    }
  }, [activeConfigData, book, baseLanguage])

  const withChipTransition = (update: () => void) => {
    const reduceMotion = prefersReducedMotion()
    const doc = typeof document !== "undefined" ? document : null
    if (!doc || typeof doc.startViewTransition !== "function" || reduceMotion) {
      update()
      return
    }
    doc.startViewTransition(() => {
      flushSync(update)
    })
  }

  const handleLanguageToggle = (code: string) => {
    withChipTransition(() => {
      const next = new Set(outputLanguages)
      if (next.has(code)) next.delete(code)
      else next.add(code)
      setOutputLanguages(next)
      persist({ output_languages: Array.from(next) })
    })
  }

  const handleLanguageRemove = (code: string) => {
    const order = Array.from(outputLanguages)
    const index = order.indexOf(code)
    const rest = order.filter((other) => other !== code)
    pendingFocusRef.current = { code: rest[index] ?? rest[index - 1] ?? null }
    withChipTransition(() => {
      const next = new Set(outputLanguages)
      next.delete(code)
      setOutputLanguages(next)
      persist({ output_languages: Array.from(next) })
    })
  }

  const persistImageTranslation = (patch: Record<string, unknown>) => {
    const existing = (bookConfigData?.config?.image_translation ?? {}) as Record<
      string,
      unknown
    >
    persist({ image_translation: { ...existing, ...patch } })
  }

  const handleTextNormalizationChange = (enabled: boolean) => {
    setTextNormalizationEnabled(enabled)
    const existing = (bookConfigData?.config?.core_tts ?? {}) as Record<
      string,
      unknown
    >
    persist({
      core_tts: {
        ...existing,
        language_normalization: enabled,
      },
    })
  }

  const handleImagesConfirm = (ids: string[]) => {
    setSelectedImageIds(ids)
    persistImageTranslation({
      enabled: ids.length > 0,
      selected_image_ids: ids.length > 0 ? ids : undefined,
    })
    setImageDialogOpen(false)
  }

  const handleRun = () => {
    if (gate.blocked || status.isRunning) return
    void queueRun({ fromStage: "translate", toStage: "translate", apiKey })
  }

  const hasLanguages = outputLanguages.size > 0
  const gate = useLandingRunGate(bookLabel, "translate", [
    { ok: storyboardReady, reason: <Trans>Run Storyboard first. It lays out the pages that get translated.</Trans> },
    { ok: hasLanguages, reason: <Trans>Add at least one language to translate into.</Trans> },
  ])
  // Output languages include the source on purpose (it stays as-is); it is never a translation target.
  const targetLanguages = Array.from(outputLanguages).filter(
    (code) => normalizeLocale(code) !== baseLanguage,
  )
  const hasAdditionalLanguages = targetLanguages.length > 0
  const added = languagesGuide({ source: baseLanguage, targets: targetLanguages })
  const numbers = numbersGuide(textNormalizationEnabled)
  const codesOf = (value: unknown) => (Array.isArray(value) ? value.map(String) : [])
  const languagesBefore = savedBefore("output_languages")
  const picturesBefore = savedBefore("image_translation.selected_image_ids")
  const picturesText = guideTextId(pictureTextGuide, "picked")

  return (
    <StepLandingShell
      title={<Trans>Languages</Trans>}
      description={<Trans>Pick the languages to add next to the original.</Trans>}
      notice={status.hasError ? <RunErrorNotice label={bookLabel} stage="translate" /> : undefined}
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="translate"
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={gate.blocked}
      disabledReason={gate.disabledReason}
      rerunLabel={<Trans>Translate again</Trans>}
      onRun={handleRun}
      canvas={
        <LanguageNrCanvas bookLabel={bookLabel} concept="a" targets={targetLanguages} sourceLanguage={baseLanguage} />
      }
      runWarning={
        flow.unfinished.length > 0
          ? { title: flowCopy.warningTitle, description: flowCopy.warningBody(flow.unfinished), confirmLabel: <Trans>Translate anyway</Trans> }
          : isFixedLayout && hasAdditionalLanguages
          ? {
              title: <FixedLayoutWarningTitle />,
              description: <FixedLayoutExtraLanguagesDescription />,
            }
          : null
      }
    >

      <PrereqGuard
        upstreamSlug="storyboard"
        stageSlug="translate"
        description={
          <Trans>
            Translation works on the pages Storyboard lays out. Finish
            Storyboard first.
          </Trans>
        }
      />

      <SettingsCard>
        <SettingGuide guide={added} value="added">
          <SettingsField
            label={<Trans>Languages to add</Trans>}
            was={languagesBefore && wasWords.list(codesOf(languagesBefore.value).map(normalizeLocale), Array.from(outputLanguages))}
            hint={
              <Trans>
                Pick the languages to translate the book into. The book's own
                language stays as it is.
              </Trans>
            }
          >
            <div className="flex flex-col gap-2.5">
              {outputLanguages.size > 0 && (
                <ul className="flex flex-wrap gap-1.5">
                  {Array.from(outputLanguages).map((code) => (
                    <li
                      key={code}
                      style={{ viewTransitionName: viewTransitionNameFor(code) }}
                    >
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-pink-200 bg-pink-50 px-2.5 py-1 text-[12px] font-medium text-pink-700 transition-colors dark:border-pink-400/30 dark:bg-pink-500/10 dark:text-pink-200">
                        {displayLang(code)}
                        <button
                          ref={(el) => {
                            if (el) chipRemoveRefs.current.set(code, el)
                            else chipRemoveRefs.current.delete(code)
                          }}
                          type="button"
                          onClick={() => handleLanguageRemove(code)}
                          aria-label={t`Remove ${displayLang(code)}`}
                          className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full text-pink-500 transition-colors hover:bg-pink-100 hover:text-pink-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-pink-300 dark:hover:bg-pink-500/20 dark:hover:text-pink-100"
                        >
                          <X className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <LanguagePicker
                selected={outputLanguages}
                onSelect={handleLanguageToggle}
                multiple
                renderBadges={false}
                label={t`Add a language`}
                inputId={pickerInputId}
                describedBy={guideTextId(added, "added")}
              />
              <FixedLayoutWarningBanner
                show={isFixedLayout}
                stageSlug="translate"
                description={<FixedLayoutExtraLanguagesDescription />}
              />
            </div>
          </SettingsField>
        </SettingGuide>
      </SettingsCard>

      <SettingsCard>
        <div className="flex items-center justify-between gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-sm font-semibold leading-5 text-foreground">
              <Trans>Math read aloud</Trans>
            </span>
            <p className="text-xs leading-relaxed text-muted-foreground">
              <Trans>
                Prepares math and LaTeX as spoken words for audio.
              </Trans>
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
            {mathReadAloudEnabled ? <Trans>Always on</Trans> : <Trans>Off</Trans>}
          </span>
        </div>
      </SettingsCard>

      <SettingsCard>
        <SettingGuide guide={numbers} value="on">
          <div className="flex items-center justify-between gap-4">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="text-normalization"
                className="text-sm font-semibold leading-5 text-foreground"
              >
                <Trans>Numbers and dates</Trans>
                <WasChip>{savedBefore("core_tts.language_normalization") && wasWords.changed}</WasChip>
              </label>
              <p className="text-xs leading-relaxed text-muted-foreground">
                <Trans>
                  Read numbers, dates and short forms out naturally in each
                  language.
                </Trans>
              </p>
            </div>
            <Switch
              id="text-normalization"
              checked={textNormalizationEnabled}
              onCheckedChange={handleTextNormalizationChange}
              aria-label={t`Read numbers and dates out naturally`}
              aria-describedby={guideTextId(numbers, "on")}
            />
          </div>
        </SettingGuide>
      </SettingsCard>

      <SettingsCard>
        <SettingGuide guide={pictureTextGuide} value="picked" unavailable={captionsReady ? undefined : { picked: <Trans>Run Image descriptions first.</Trans> }}>
          <SettingsField
            label={<Trans>Text in pictures</Trans>}
            was={picturesBefore && wasWords.list(codesOf(picturesBefore.value), selectedImageIds)}
            hint={
              <Trans>
                Translate words that are part of a picture (signs, labels). Choose
                the pictures to translate; the others stay in the book's
                language.
              </Trans>
            }
          >
            <div className="flex flex-col gap-2">
              {selectedImageIds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setImageDialogOpen(true)}
                  disabled={!captionsReady}
                  aria-describedby={picturesText}
                  className="group flex w-full items-center gap-3 rounded-md border border-border bg-card px-3 py-2.5 text-left transition-colors hover:border-border hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-pink-100 text-pink-700 dark:bg-pink-500/20 dark:text-pink-200">
                    <Images className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                  </span>
                  <span className="flex-1 text-[13px] font-medium text-foreground">
                    {t`${plural(selectedImageIds.length, { one: "# picture chosen", other: "# pictures chosen" })}`}
                  </span>
                  <Pencil
                    className="h-3.5 w-3.5 text-muted-foreground transition-colors group-hover:text-foreground"
                    strokeWidth={2}
                    aria-hidden
                  />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setImageDialogOpen(true)}
                  disabled={!captionsReady}
                  aria-describedby={picturesText}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-border bg-muted px-3 py-3 text-[12px] font-medium text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Images
                    className="h-3.5 w-3.5"
                    strokeWidth={2.25}
                    aria-hidden
                  />
                  <Trans>Choose pictures…</Trans>
                </button>
              )}

              {!captionsReady && (
                <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11.5px] text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
                  <AlertCircle
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600"
                    strokeWidth={2}
                    aria-hidden
                  />
                  <span>
                    <Trans>
                      Run Image descriptions first. Only pictures with a
                      description can be chosen.
                    </Trans>
                  </span>
                </div>
              )}
            </div>
          </SettingsField>
        </SettingGuide>
      </SettingsCard>

      {imageDialogOpen && (
        <SelectImagesDialog
          bookLabel={bookLabel}
          initialSelected={selectedImageIds}
          onConfirm={handleImagesConfirm}
          onClose={() => setImageDialogOpen(false)}
        />
      )}
    </StepLandingShell>
  )
}
