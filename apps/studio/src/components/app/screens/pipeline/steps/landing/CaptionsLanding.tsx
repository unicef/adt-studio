import { useState, useEffect, useMemo , type ReactNode } from "react"
import { BookOpen, GraduationCap, Sprout } from "lucide-react"
import { CustomInstructionsField } from "./ui/CustomInstructionsField"
import { Trans, useLingui } from "@lingui/react/macro"
import { msg } from "@lingui/core/macro"
import { i18n as linguiI18n } from "@lingui/core"
import type { MessageDescriptor } from "@lingui/core"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { StepLandingShell } from "./StepLandingShell"
import { CaptionsNrCanvas } from "./nr-canvas/stages/Captions"
import { useLandingRunGate } from "./useLandingRunGate"
import { RunErrorNotice } from "../shared/RunErrorNotice"
import { PrereqGuard } from "@/components/pipeline/components/PrereqGuard"
import {
  SettingsCard,
  SettingsField,
} from "./ui/SettingsCard"
import { guideTextId } from "./guides/guide"
import { SettingGuide } from "./guides/SettingGuide"
import { captionsNoteGuide, levelGuide } from "./guides/content/captions"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useActiveConfig } from "@/hooks/use-debug"
import { useStageStatus } from "@/hooks/use-stage-status"
import { useApiKey } from "@/hooks/use-api-key"
import { usePersistConfig } from "@/hooks/use-persist-config"
import { useConfigDraft, useSavedBefore } from "@/hooks/config-draft"
import { NotesField } from "./ui/NotesField"
import { useWasWords } from "./ui/WasChip"
import { useComposeBookContext } from "@/hooks/use-compose-book-context"
import type { GradeLevelKey } from "@/components/pipeline/stages/captions/components/CaptionsPreview"
import { useConsentedQueueRun } from "@/components/app/screens/pipeline/runs/ProtectedRunConsent"

const GRADE_LEVEL_HINTS: Record<GradeLevelKey, MessageDescriptor> = {
  early: msg`Short, simple sentences for kindergarten through 5th grade.`,
  middle: msg`Clear, detailed descriptions for middle and high school readers.`,
  advanced: msg`Detailed, technical descriptions for college and adult readers.`,
}

export function CaptionsLanding({ bookLabel, beforeRun }: { bookLabel: string; beforeRun?: ReactNode }) {
  const { t } = useLingui()
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const persist = usePersistConfig(bookLabel)
  const { apiKey } = useApiKey()
  const queueRun = useConsentedQueueRun()
  const status = useStageStatus("captions")
  const storyboardStatus = useStageStatus("storyboard")
  const storyboardReady = storyboardStatus.isCompleted
  const gate = useLandingRunGate(bookLabel, "captions", [
    { ok: storyboardReady, reason: <Trans>Run Storyboard first. Image descriptions are written for the pictures it places on the pages.</Trans> },
  ])
  const { compose: composeBookContext, canAutoFill } = useComposeBookContext(
    bookLabel,
    t`When describing images, mention any culturally specific objects, locations, or recurring characters by name.`,
  )


  const inSettings = useConfigDraft(bookLabel) !== null
  const savedBefore = useSavedBefore(bookLabel)
  const wasWords = useWasWords()
  const [gradeLevel, setGradeLevel] = useState<GradeLevelKey>("middle")
  const [userPrompt, setUserPrompt] = useState("")

  useEffect(() => {
    if (!activeConfigData) return
    const m = activeConfigData.merged as Record<string, unknown>
    if (
      m.image_captioning_grade_level === "early" ||
      m.image_captioning_grade_level === "middle" ||
      m.image_captioning_grade_level === "advanced"
    ) {
      setGradeLevel(m.image_captioning_grade_level)
    }
    if (typeof m.image_captioning_user_prompt === "string") {
      setUserPrompt(m.image_captioning_user_prompt)
    }
  }, [activeConfigData])

  const handleGradeChange = (value: GradeLevelKey) => {
    setGradeLevel(value)
    persist({ image_captioning_grade_level: value })
  }

  const handleUserPromptChange = (value: string) => {
    setUserPrompt(value)
    persist({ image_captioning_user_prompt: value })
  }

  const handleRun = () => {
    if (gate.blocked || status.isRunning) return
    void queueRun({ fromStage: "captions", toStage: "captions", apiKey })
  }

  const gradeOptions = useMemo(
    () => [
      {
        value: "early" as const,
        label: t`Early`,
        describedBy: guideTextId(levelGuide, "early"),
        icon: <Sprout className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />,
      },
      {
        value: "middle" as const,
        label: t`Middle`,
        describedBy: guideTextId(levelGuide, "middle"),
        icon: <BookOpen className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />,
      },
      {
        value: "advanced" as const,
        label: t`Advanced`,
        describedBy: guideTextId(levelGuide, "advanced"),
        icon: (
          <GraduationCap className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        ),
      },
    ],
    [t],
  )

  const levelBefore = savedBefore("image_captioning_grade_level")
  const nameBefore = levelBefore && gradeOptions.find((option) => option.value === levelBefore.value)?.label
  const gradeLabel = gradeOptions.find((option) => option.value === gradeLevel)?.label
  return (
    <StepLandingShell
      title={getStageLabelI18n("captions")}
      description={<Trans>Pick the reading level for the descriptions.</Trans>}
      notice={status.hasError ? <RunErrorNotice label={bookLabel} stage="captions" /> : undefined}
      beforeRun={beforeRun}
      bookLabel={bookLabel}
      stageSlug="captions"
      isRunning={status.isRunning}
      isCompleted={status.isCompleted}
      hasError={status.hasError}
      canRun={true}
      extraDisabled={gate.blocked}
      disabledReason={storyboardReady ? gate.disabledReason : undefined}
      rerunLabel={<Trans>Re-run</Trans>}
      onRun={handleRun}
      canvas={
        <CaptionsNrCanvas bookLabel={bookLabel} concept="a" gradeLevel={gradeLevel} gradeLabel={gradeLabel ?? ""} />
      }
    >

      <PrereqGuard
        upstreamSlug="storyboard"
        stageSlug="captions"
        description={
          <Trans>
            Image descriptions are written for the pictures Storyboard places on
            the pages. Finish Storyboard first.
          </Trans>
        }
      />

      <SettingsCard>
        <SettingGuide guide={levelGuide} value={gradeLevel}>
          <SettingsField
            label={<Trans>Reading level</Trans>}
            was={nameBefore && wasWords.was(nameBefore)}
            hint={linguiI18n._(GRADE_LEVEL_HINTS[gradeLevel])}
          >
            <SegmentedControl
              options={gradeOptions}
              value={gradeLevel}
              onValueChange={handleGradeChange}
            />
          </SettingsField>
        </SettingGuide>
      </SettingsCard>

      {inSettings ? (
        <NotesField
          value={userPrompt}
          onChange={handleUserPromptChange}
          compose={composeBookContext}
          canAutoFill={canAutoFill}
          placeholder={t`e.g. mention colors, name the characters, keep words simple…`}
          hint={<Trans>Tone, what to focus on, or words to use.</Trans>}
          was={savedBefore("image_captioning_user_prompt") && wasWords.changed}
        />
      ) : (
      <SettingsCard>
        <SettingGuide guide={captionsNoteGuide} value="note">
          <SettingsField
            label={<Trans>Notes for the AI (optional)</Trans>}
            hint={
              <Trans>
                Optional. Add notes about tone, what to focus on or which words to
                use. Auto-fill starts from the book's title, language and summary.
              </Trans>
            }
          >
            <CustomInstructionsField
              value={userPrompt}
              onChange={handleUserPromptChange}
              compose={composeBookContext}
              canAutoFill={canAutoFill}
              accentHex="#0d9488"
              describedBy={guideTextId(captionsNoteGuide, "note")}
              dialogDescription={t`Optional notes on how the pictures should be described. Auto-fill starts from the book's title, language and summary.`}
              placeholder={t`e.g. mention colors, name the characters, keep words simple…`}
            />
          </SettingsField>
        </SettingGuide>
      </SettingsCard>
      )}
    </StepLandingShell>
  )
}

