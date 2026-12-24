import { useState, useEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useActiveConfig } from "@/hooks/use-debug"
import { savePromptDraft, toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { useStageSettingsBar } from "@/hooks/use-stage-settings-bar"
import { useDirtyTabTracker } from "@/hooks/use-settings-dirty-tabs"
import { useStepConfig } from "@/hooks/use-step-config"
import { STEP_SETTINGS_ANCHORS } from "@/components/app/screens/pipeline/settings/searchIndex"
import {
  NumberRow,
  OpenRow,
  SettingsGroup,
  SettingsGroups,
  StatusPill,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { InstructionPill, InstructionView } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { QuizSectionTypesLevel } from "./settings/QuizSectionTypesLevel"

const PROMPT_TABS = ["prompt"]

export function QuizzesSettings({ bookLabel, tab = "general" }: { bookLabel: string; headerTarget?: HTMLDivElement | null; tab?: string }) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()
  const queryClient = useQueryClient()

  const [pagesPerQuiz, setPagesPerQuiz] = useState("")
  const [matchBookStyle, setMatchBookStyle] = useState(true)
  const [promptDraft, setPromptDraft] = useState<PromptDraft | null>(null)
  const [sectionTypes, setSectionTypes] = useState<Record<string, string>>({})
  const [quizSectionTypes, setQuizSectionTypes] = useState<Set<string>>(new Set())

  const { markedTabs, markTab, resetMarkedTabs } = useDirtyTabTracker()
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const markDirty = (field: string) => {
    setDirty((prev) => ({ ...prev, [field]: true }))
    markTab(tab)
  }

  const merged = activeConfigData?.merged as Record<string, unknown> | undefined
  const quiz = useStepConfig(merged, "quiz_generation", markDirty)

  useEffect(() => {
    if (!activeConfigData) return
    setSectionTypes({})
    setQuizSectionTypes(new Set())
    const m = activeConfigData.merged as Record<string, unknown>
    if (m.quiz_generation && typeof m.quiz_generation === "object") {
      const qg = m.quiz_generation as Record<string, unknown>
      if (qg.pages_per_quiz != null) setPagesPerQuiz(String(qg.pages_per_quiz))
      if (Array.isArray(qg.quiz_section_types)) {
        setQuizSectionTypes(new Set(qg.quiz_section_types as string[]))
      }
      setMatchBookStyle(qg.match_book_style !== false)
    }
    if (m.section_types && typeof m.section_types === "object") {
      const all = m.section_types as Record<string, string>
      const disabled = new Set(Array.isArray(m.disabled_section_types) ? m.disabled_section_types as string[] : [])
      setSectionTypes(Object.fromEntries(Object.entries(all).filter(([k]) => !disabled.has(k))))
    }
  }, [activeConfigData])

  const toggleQuizSectionType = (key: string) => {
    markDirty("quiz_generation")
    markDirty("quiz_section_types")
    setQuizSectionTypes((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const shouldWrite = (field: string) =>
    dirty[field] || (bookConfigData?.config && field in bookConfigData.config)

  const buildOverrides = () => {
    const overrides: Record<string, unknown> = {}
    if (bookConfigData?.config) Object.assign(overrides, bookConfigData.config)

    if (shouldWrite("quiz_generation")) {
      const existing = (bookConfigData?.config?.quiz_generation ?? {}) as Record<string, unknown>
      const nextQuizGeneration: Record<string, unknown> = {
        ...existing,
        ...quiz.configOverrides,
        pages_per_quiz: pagesPerQuiz ? Number(pagesPerQuiz) : undefined,
      }
      if (dirty.quiz_section_types || "quiz_section_types" in existing) {
        nextQuizGeneration.quiz_section_types = Array.from(quizSectionTypes)
      }
      if (dirty.match_book_style || "match_book_style" in existing) {
        nextQuizGeneration.match_book_style = matchBookStyle
      }
      overrides.quiz_generation = nextQuizGeneration
    }
    return overrides
  }

  const save = async () => {
    if (promptDraft != null) {
      await savePromptDraft(queryClient, "quiz_generation", bookLabel, promptDraft)
    }
    await updateConfig.mutateAsync({ label: bookLabel, config: buildOverrides() })
    setDirty({})
    setPromptDraft(null)
    resetMarkedTabs()
  }

  const dirtyTabs = [
    ...markedTabs,
    ...(promptDraft != null ? ["prompt"] : []),
  ].filter((tabKey, i, all) => all.indexOf(tabKey) === i)

  useStageSettingsBar({
    stage: "quizzes",
    bookLabel,
    dirty: dirtyTabs.length > 0,
    dirtyTabs,
    saving: updateConfig.isPending,
    save,
    showSaveOnly: PROMPT_TABS.includes(tab),
  })

  const sectionTypeKeys = Object.keys(sectionTypes).filter((k) => !k.startsWith("activity_"))

  if (tab === "prompt") {
    return (
      <InstructionView
        name={t`Quiz writing`}
        promptName="quiz_generation"
        bookLabel={bookLabel}
        title={t`Quiz writing`}
        description={t`Writes each question, its answers and explanations.`}
        draft={promptDraft}
        model={quiz.model}
        onModelChange={quiz.onModelChange}
        maxRetries={quiz.maxRetries}
        onMaxRetriesChange={quiz.onMaxRetriesChange}
        onContentChange={(content, modelId) => setPromptDraft(toPromptDraft(content, modelId))}
      />
    )
  }

  if (tab === "section-types") {
    return (
      <QuizSectionTypesLevel
        keys={sectionTypeKeys}
        descriptions={sectionTypes}
        selected={quizSectionTypes}
        onToggle={toggleQuizSectionType}
      />
    )
  }

  const usedCount = sectionTypeKeys.filter((key) => quizSectionTypes.has(key)).length

  // "Add a quiz" is an action on the Quizzes screen, not a setting, so it is not offered here.
  return (
    <SettingsGroups>
      <SettingsGroup title={t`Quizzes`}>
        {!dialog?.hasChoices && (
          <NumberRow
            id={STEP_SETTINGS_ANCHORS.quizzesPagesPerQuiz}
            label={t`Pages per quiz`}
            help={t`A quiz is added after this many pages.`}
            value={pagesPerQuiz}
            onChange={(value) => {
              setPagesPerQuiz(value)
              markDirty("quiz_generation")
            }}
            placeholder="3"
            min={1}
          />
        )}
        <SwitchRow
          id={STEP_SETTINGS_ANCHORS.quizzesMatchStyle}
          label={t`Match the book's style`}
          help={t`Quizzes use the book's fonts, sizes and colours.`}
          checked={matchBookStyle}
          onCheckedChange={(value) => {
            setMatchBookStyle(value)
            markDirty("quiz_generation")
            markDirty("match_book_style")
          }}
        />
        <OpenRow
          id={STEP_SETTINGS_ANCHORS.quizzesSectionTypes}
          label={t`Section types used`}
          help={t`Quizzes are written from these kinds of sections.`}
          pill={<StatusPill kind="default">{t`${usedCount} of ${sectionTypeKeys.length}`}</StatusPill>}
          tab="section-types"
        />
      </SettingsGroup>

      <SettingsGroup title={t`AI instructions`} note={t`What the AI is told at each part`}>
        <OpenRow
          label={t`Quiz writing`}
          help={t`Writes each question, its answers and explanations.`}
          pill={<InstructionPill promptName="quiz_generation" bookLabel={bookLabel} model={quiz.model} draft={promptDraft} />}
          tab="prompt"
        />
      </SettingsGroup>
    </SettingsGroups>
  )
}
