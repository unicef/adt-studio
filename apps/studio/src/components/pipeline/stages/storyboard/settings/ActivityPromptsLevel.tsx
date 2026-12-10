import { useState } from "react"
import { ChevronLeft } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { usePromptOverride } from "@/components/pipeline/components/PromptViewer/usePromptOverride"
import { InstructionView } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { LevelIntro, OpenRow, StatusPill } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { getActivityLabel, type ActivityStrategy } from "./labels"

export interface ActivityPromptsLevelProps {
  bookLabel: string
  activities: Record<string, ActivityStrategy>
  /** The activity type whose instructions are open (or were last open). */
  selected: string
  onSelect: (name: string) => void
  model: string
  onModelChange: (value: string) => void
  retries: string
  onRetriesChange: (value: string) => void
  promptDraft: PromptDraft | null
  answerDraft: PromptDraft | null
  onPromptDraftChange: (draft: PromptDraft | null) => void
  onAnswerDraftChange: (draft: PromptDraft | null) => void
}

/**
 * Activities, one level down: a list of the activity types, each opening its AI
 * instruction (and the one that finds its answers) in place.
 */
export function ActivityPromptsLevel(props: ActivityPromptsLevelProps) {
  const [editing, setEditing] = useState(false)
  const activity = props.activities[props.selected]
  if (editing && activity) {
    return <ActivityEditor {...props} activity={activity} onBack={() => setEditing(false)} />
  }
  return (
    <ActivityList
      {...props}
      onOpen={(name) => {
        props.onSelect(name)
        setEditing(true)
      }}
    />
  )
}

function ActivityList({
  bookLabel,
  activities,
  selected,
  model,
  promptDraft,
  answerDraft,
  onOpen,
}: ActivityPromptsLevelProps & { onOpen: (name: string) => void }) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const names = Object.keys(activities)
  const count = t`${plural(names.length, { one: "# type", other: "# types" })}`
  useLevelHeading(t`Activities`, t`${dialog?.stepName ?? ""} · ${count}`)

  return (
    <div className="flex flex-col gap-6">
      <LevelIntro>
        <Trans>Each activity type has its own AI instruction. Most also have one that finds the right answers.</Trans>
      </LevelIntro>
      {names.length === 0 ? (
        <p className="rounded-xl border px-5 py-6 text-center text-[13px] text-muted-foreground">
          <Trans>This book has no activity types.</Trans>
        </p>
      ) : (
        <div role="list" aria-label={t`Activities`} className="flex flex-col divide-y overflow-hidden rounded-xl border bg-background">
          {names.map((name) => {
            const strategy = activities[name]
            const isSelected = name === selected
            return (
              <div role="listitem" key={name}>
                <OpenRow
                  label={getActivityLabel(name)}
                  help={
                    strategy.answer_prompt
                      ? t`Writes the activity, then finds its answers.`
                      : t`Writes the activity.`
                  }
                  onOpen={() => onOpen(name)}
                  pill={
                    <ActivityPill
                      bookLabel={bookLabel}
                      strategy={strategy}
                      model={isSelected ? model : strategy.model}
                      unsaved={isSelected && (promptDraft != null || answerDraft != null)}
                    />
                  }
                />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ActivityPill({
  bookLabel,
  strategy,
  model,
  unsaved,
}: {
  bookLabel: string
  strategy: ActivityStrategy
  model?: string
  unsaved: boolean
}) {
  const prompt = usePromptOverride(strategy.prompt, bookLabel, model)
  // Activities without an answer step check the same prompt twice (a cached query).
  const answers = usePromptOverride(strategy.answer_prompt ?? strategy.prompt, bookLabel, model)
  return <StatusPill kind={unsaved || prompt.edited || answers.edited ? "edited" : "default"} />
}

type Part = "activity" | "answers"

function ActivityEditor({
  bookLabel,
  activity,
  selected,
  model,
  onModelChange,
  retries,
  onRetriesChange,
  promptDraft,
  answerDraft,
  onPromptDraftChange,
  onAnswerDraftChange,
  onBack,
}: ActivityPromptsLevelProps & { activity: ActivityStrategy; onBack: () => void }) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const [part, setPart] = useState<Part>("activity")
  const answers = part === "answers" && activity.answer_prompt != null
  const label = getActivityLabel(selected)

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex shrink-0 items-center gap-3">
        <Button type="button" variant="ghost" size="compact" className="-ml-2 text-[13px]" onClick={onBack}>
          <ChevronLeft aria-hidden />
          <Trans>All activity types</Trans>
        </Button>
        <div className="min-w-0 flex-1" />
        {activity.answer_prompt && (
          <SegmentedControl<Part>
            className="w-[220px]"
            color={dialog?.hex}
            value={part}
            onValueChange={setPart}
            ariaLabel={t`Which instruction`}
            options={[
              { value: "activity", label: t`Activity` },
              { value: "answers", label: t`Answers` },
            ]}
          />
        )}
      </div>
      <div className="min-h-0 flex-1">
        {answers ? (
          <InstructionView
            key={`${selected}-answers`}
            name={t`${label} answers`}
            promptName={activity.answer_prompt ?? ""}
            bookLabel={bookLabel}
            title={t`Answer Prompt`}
            description={t`Extracts the correct answer key from the generated activity HTML.`}
            draft={answerDraft}
            model={model}
            onModelChange={onModelChange}
            maxRetries={retries}
            onMaxRetriesChange={onRetriesChange}
            onContentChange={(content, modelId) => onAnswerDraftChange(toPromptDraft(content, modelId))}
          />
        ) : (
          <InstructionView
            key={`${selected}-activity`}
            name={label}
            promptName={activity.prompt}
            bookLabel={bookLabel}
            title={t`Generation Prompt`}
            description={t`Generates the interactive HTML for this activity type.`}
            draft={promptDraft}
            model={model}
            onModelChange={onModelChange}
            maxRetries={retries}
            onMaxRetriesChange={onRetriesChange}
            onContentChange={(content, modelId) => onPromptDraftChange(toPromptDraft(content, modelId))}
          />
        )}
      </div>
    </div>
  )
}
