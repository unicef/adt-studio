import { useState, useEffect, useId, useMemo, useRef, type ReactNode } from "react"
import { Minus, Plus } from "lucide-react"
import { Link } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  SegmentedControl,
  type SegmentedControlOption,
} from "@/components/ui/segmented-control"
import { StepLandingShell } from "./StepLandingShell"
import { useLandingRunGate } from "./useLandingRunGate"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { HistoryRestoreNotice } from "../shared/HistoryRestoreNotice"
import { quizzesVersionDiff } from "../shared/versionDiffs"
import { useQuizzes } from "@/hooks/use-quizzes"
import { PrereqGuard } from "@/components/pipeline/components/PrereqGuard"
import {
  SettingsCard,
  SettingsField,
} from "./ui/SettingsCard"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { oftenGuide, placeGuide } from "./guides/content/quizzes"
import { useActiveConfig } from "@/hooks/use-debug"
import { useBookConfig } from "@/hooks/use-book-config"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useApiKey } from "@/hooks/use-api-key"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useConfigDraft, useSavedBefore } from "@/hooks/config-draft"
import { useWasWords } from "./ui/WasChip"
import { QuizzesNrCanvas } from "./nr-canvas/stages/Quizzes"
import { useKeptSections } from "./book-canvas/useKeptSections"
import { AddQuizDialog } from "@/components/pipeline/stages/quizzes/AddQuizDialog"
import { settingsLinkFrom } from "@/components/app/screens/pipeline/book-settings/settingsFrom"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

const DEFAULT_PAGES_PER_QUIZ = 3

type QuizMode = "frequency" | "specific"

export function QuizzesLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { t } = useLingui()
  const quizzesQuery = useQuizzes(bookLabel)
  const historyDiff = useMemo(() => quizzesVersionDiff(t), [t])
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const queueRun = useConsentedQueueRun()
  const status = useStageStatus("quizzes")
  const storyboardStatus = useStageStatus("storyboard")
  const storyboardReady = storyboardStatus.isCompleted
  const gate = useLandingRunGate(bookLabel, "quizzes", [
    {
      ok: storyboardReady,
      reason: (
        <Trans>
          Run Storyboard first — quizzes are written from the pages it lays
          out.
        </Trans>
      ),
    },
  ])

  // Settings are for the run over the whole book; one quiz from picked pages is added on the Quizzes screen.
  const inSettings = useConfigDraft(bookLabel) !== null
  const everyBefore = useSavedBefore(bookLabel)("quiz_generation.pages_per_quiz")
  const wasWords = useWasWords()
  const frequencyId = useId()
  const frequencyUnitId = `${frequencyId}-unit`
  const frequencyErrorId = `${frequencyId}-error`
  const frequencyEndId = `${frequencyId}-end`
  const [mode, setMode] = useState<QuizMode>("frequency")
  const [showAddQuiz, setShowAddQuiz] = useState(false)
  const [pagesPerQuiz, setPagesPerQuiz] = useState(String(DEFAULT_PAGES_PER_QUIZ))
  const lastValidPagesPerQuiz = useRef(DEFAULT_PAGES_PER_QUIZ)
  const { pageCount } = useKeptSections(bookLabel)
  // Most pages a quiz can cover: the whole book. Unknown until the pages load.
  const maxPagesPerQuiz = pageCount > 0 ? pageCount : null

  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    const qg = m.quiz_generation as Record<string, unknown> | undefined
    if (qg?.pages_per_quiz != null) {
      const n = Number(qg.pages_per_quiz)
      if (!Number.isInteger(n) || n < 1) return
      setPagesPerQuiz(String(n))
      lastValidPagesPerQuiz.current = n
    }
  }, [activeConfigData])

  const parsedPagesPerQuiz = /^\d+$/.test(pagesPerQuiz.trim()) ? Number(pagesPerQuiz.trim()) : NaN
  const frequencyValid = Number.isInteger(parsedPagesPerQuiz) && parsedPagesPerQuiz >= 1
  const clampPagesPerQuiz = (n: number) => Math.max(1, maxPagesPerQuiz == null ? n : Math.min(n, maxPagesPerQuiz))
  const effectivePagesPerQuiz = frequencyValid ? clampPagesPerQuiz(parsedPagesPerQuiz) : lastValidPagesPerQuiz.current
  const quizAtEnd = maxPagesPerQuiz != null && effectivePagesPerQuiz >= maxPagesPerQuiz

  const savePagesPerQuiz = (n: number) => {
    if (n === lastValidPagesPerQuiz.current) return
    lastValidPagesPerQuiz.current = n
    const existing =
      (bookConfigData?.config?.quiz_generation as Record<string, unknown>) ?? {}
    persist({ quiz_generation: { ...existing, pages_per_quiz: n } })
  }

  // Typing keeps whatever was typed (so a mistake can be seen and fixed); only a valid number is saved.
  const handleFrequencyChange = (value: string) => {
    setPagesPerQuiz(value)
    const trimmed = value.trim()
    if (!/^\d+$/.test(trimmed)) return
    const n = Number(trimmed)
    if (n < 1) return
    savePagesPerQuiz(clampPagesPerQuiz(n))
  }

  // Leaving the field settles a number above the page count on the page count; an invalid entry stays, with its message.
  const handleFrequencyBlur = () => {
    if (!frequencyValid) return
    const clamped = clampPagesPerQuiz(parsedPagesPerQuiz)
    setPagesPerQuiz(String(clamped))
  }

  const stepFrequency = (delta: number) => {
    const next = clampPagesPerQuiz(effectivePagesPerQuiz + delta)
    setPagesPerQuiz(String(next))
    savePagesPerQuiz(next)
  }

  const handleRun = () => {
    if (gate.blocked || status.isRunning) return
    if (mode === "specific") {
      setShowAddQuiz(true)
      return
    }
    void queueRun({ fromStage: "quizzes", toStage: "quizzes", apiKey })
  }

  const disabledReason = gate.disabledReason ?? (status.isRunning ? (
    <Trans>Quizzes are being created. Wait for that to finish before adding a quiz.</Trans>
  ) : undefined)

  const often = oftenGuide({ every: effectivePagesPerQuiz, pageCount })
  const modeOptions: SegmentedControlOption<QuizMode>[] = [
    { value: "frequency", label: t`Every few pages`, describedBy: guideTextId(placeGuide, "frequency") },
    { value: "specific", label: t`Pages I pick`, describedBy: guideTextId(placeGuide, "specific") },
  ]

  return (
    <StepLandingShell
      title={<Trans>Quizzes</Trans>}
      description={<Trans>Choose where quizzes go and how many questions.</Trans>}
      notice={
        status.hasError ? (
          <RunErrorNotice label={bookLabel} stage="quizzes" />
        ) : (
          <HistoryRestoreNotice
            label={bookLabel}
            step="quiz-generation"
            message={<Trans>There's an earlier version of these questions. Restore it instead of running again.</Trans>}
            version={quizzesQuery.data?.version ?? null}
            historyVersion={quizzesQuery.data?.historyVersion ?? null}
            diff={historyDiff}
          />
        )
      }
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="quizzes"
      nothingFacts={{ quizMode: mode, pagesPerQuiz: effectivePagesPerQuiz }}
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={gate.blocked}
      disabledReason={disabledReason}
      runLabel={mode === "specific" ? <Trans>Add a quiz</Trans> : undefined}
      rerunLabel={mode === "specific" ? <Trans>Add a quiz</Trans> : <Trans>Re-run</Trans>}
      onRun={handleRun}
      canvas={
        <QuizzesNrCanvas bookLabel={bookLabel} concept="a" pagesPerQuiz={effectivePagesPerQuiz} mode={mode} />
      }
    >

      <PrereqGuard
        upstreamSlug="storyboard"
        stageSlug="quizzes"
        description={
          <Trans>
            Quizzes are written from the pages Storyboard lays out. Finish
            Storyboard first.
          </Trans>
        }
      />

      <SettingsCard>
        {!inSettings && (
        <SettingGuide guide={placeGuide} value={mode}>
          <SettingsField
            label={<Trans>Where they go</Trans>}
            suggest="quizzes.mode"
            hint={
              mode === "frequency" ? (
                <Trans>
                  Create quizzes across the whole book, one after every few
                  pages.
                </Trans>
              ) : (
                <Trans>
                  Create one quiz from the pages you pick and choose where it
                  goes in the book.
                </Trans>
              )
            }
          >
            <SegmentedControl
              options={modeOptions}
              value={mode}
              onValueChange={setMode}
            />
          </SettingsField>
        </SettingGuide>
        )}

        {mode === "frequency" && (
          <SettingGuide guide={often} value="every">
            <SettingsField
              label={<Trans>How often</Trans>}
              was={everyBefore && wasWords.was(String(everyBefore.value))}
              htmlFor={frequencyId}
              hint={
                inSettings ? (
                  <Trans>How many pages each quiz covers. A lower number means more quizzes.</Trans>
                ) : (
                <Trans>
                  How many pages each quiz covers. A lower number means more
                  quizzes. Only pages with the section types chosen in{" "}
                  <Link to="/pipeline/$label/$step/settings" params={{ label: bookLabel, step: "quizzes" }} search={settingsLinkFrom("quizzes")} className="underline underline-offset-2 hover:text-foreground">
                    Quiz settings
                  </Link>{" "}
                  count.
                </Trans>
                )
              }
            >
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-9"
                    onClick={() => stepFrequency(-1)}
                    disabled={effectivePagesPerQuiz <= 1}
                    aria-label={t`Fewer pages per quiz`}
                    aria-controls={frequencyId}
                  >
                    <Minus aria-hidden />
                  </Button>
                  <Input
                    id={frequencyId}
                    aria-describedby={[frequencyUnitId, guideTextId(often, "every"), quizAtEnd && frequencyValid && frequencyEndId, !frequencyValid && frequencyErrorId].filter(Boolean).join(" ")}
                    aria-invalid={!frequencyValid || undefined}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={pagesPerQuiz}
                    onChange={(e) => handleFrequencyChange(e.target.value)}
                    onBlur={handleFrequencyBlur}
                    onKeyDown={(e) => {
                      // ↑/↓ step the value, like the −/+ buttons.
                      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                        e.preventDefault()
                        stepFrequency(e.key === "ArrowUp" ? 1 : -1)
                      }
                    }}
                    className="h-9 w-16 text-center tabular-nums aria-invalid:border-destructive aria-invalid:ring-destructive/30"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-9"
                    onClick={() => stepFrequency(1)}
                    disabled={maxPagesPerQuiz != null && effectivePagesPerQuiz >= maxPagesPerQuiz}
                    aria-label={t`More pages per quiz`}
                    aria-controls={frequencyId}
                  >
                    <Plus aria-hidden />
                  </Button>
                </div>
                <span id={frequencyUnitId} className="text-[13px] text-muted-foreground">
                  <Trans>pages per quiz</Trans>
                </span>
              </div>
              {quizAtEnd && frequencyValid && (
                <p id={frequencyEndId} className="text-xs text-muted-foreground">
                  <Trans>One quiz at the end of the book.</Trans>
                </p>
              )}
              <p id={frequencyErrorId} aria-live="polite" className="text-xs font-medium text-destructive empty:hidden">
                {frequencyValid
                  ? null
                  : maxPagesPerQuiz != null
                    ? t`Use a number from 1 to ${maxPagesPerQuiz}.`
                    : t`Use a whole number of 1 or more.`}
              </p>
            </SettingsField>
          </SettingGuide>
        )}
      </SettingsCard>

      <AddQuizDialog
        open={showAddQuiz}
        onOpenChange={setShowAddQuiz}
        bookLabel={bookLabel}
        onCreated={() => setShowAddQuiz(false)}
      />
    </StepLandingShell>
  )
}
