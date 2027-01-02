import { useEffect, useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { Input } from "@/components/ui/input"
import { savePromptDraft, toPromptDraft, type PromptDraft } from "@/components/pipeline/components/PromptViewer"
import { useStageSettingsBar } from "@/hooks/use-stage-settings-bar"
import { useActiveConfig } from "@/hooks/use-debug"
import { useBookConfig, useUpdateBookConfig } from "@/hooks/use-book-config"
import { useStepConfig } from "@/hooks/use-step-config"
import { STEP_SETTINGS_ANCHORS } from "@/components/app/screens/pipeline/settings/searchIndex"
import { useLingui } from "@lingui/react/macro"
import { useDirtyTabTracker } from "@/hooks/use-settings-dirty-tabs"
import { cn } from "@/lib/utils"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { InstructionPill, InstructionView } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import {
  NumberRow,
  OpenRow,
  SD_INPUT,
  SettingsGroup,
  SettingsGroups,
  SettingsRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"

const DEFAULT_PROMPT = "easy_read"
const DEFAULT_BATCH_SIZE = "50"
const OPTIONS_TAB = "general"
const INSTRUCTION_TAB = "easy-read-prompt"

export function EasyReadSettings({
  bookLabel,
  tab = OPTIONS_TAB,
}: {
  bookLabel: string
  headerTarget?: HTMLDivElement | null
  tab?: string
}) {
  const { t } = useLingui()
  const { data: bookConfigData } = useBookConfig(bookLabel)
  const { data: activeConfigData } = useActiveConfig(bookLabel)
  const updateConfig = useUpdateBookConfig()
  const queryClient = useQueryClient()
  const [promptDraft, setPromptDraft] = useState<PromptDraft | null>(null)
  const [promptName, setPromptName] = useState(DEFAULT_PROMPT)
  const [batchSize, setBatchSize] = useState(DEFAULT_BATCH_SIZE)

  const dialog = useSettingsDialog()

  // Track which levels the user touched (the model and attempts sit on the instruction level).
  const { markedTabs, markTab, resetMarkedTabs } = useDirtyTabTracker()
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const markDirty = (field: string) => {
    setDirty((prev) => ({ ...prev, [field]: true }))
    markTab(tab)
  }

  const merged = activeConfigData?.merged as Record<string, unknown> | undefined
  const easyRead = useStepConfig(merged, "easy_read", markDirty)

  useEffect(() => {
    if (!activeConfigData) return
    const cfg = (activeConfigData.merged as Record<string, unknown>).easy_read
    if (cfg && typeof cfg === "object") {
      const easyReadConfig = cfg as Record<string, unknown>
      setPromptName(typeof easyReadConfig.prompt === "string" ? easyReadConfig.prompt : DEFAULT_PROMPT)
      setBatchSize(easyReadConfig.batch_size != null ? String(easyReadConfig.batch_size) : DEFAULT_BATCH_SIZE)
    } else {
      setPromptName(DEFAULT_PROMPT)
      setBatchSize(DEFAULT_BATCH_SIZE)
    }
  }, [activeConfigData])

  const shouldWrite = (field: string) =>
    dirty[field] || (bookConfigData?.config && field in bookConfigData.config)

  const buildOverrides = () => {
    const overrides: Record<string, unknown> = {}
    if (bookConfigData?.config) Object.assign(overrides, bookConfigData.config)

    if (shouldWrite("easy_read")) {
      const existing = (bookConfigData?.config?.easy_read ?? {}) as Record<string, unknown>
      overrides.easy_read = {
        ...existing,
        ...easyRead.configOverrides,
        // Saving + rerunning from settings implies Easy Read should be on —
        // there is no separate enable toggle; running the stage enables it.
        enabled: true,
        prompt: promptName.trim() || DEFAULT_PROMPT,
        batch_size: batchSize.trim() ? Number(batchSize.trim()) : undefined,
      }
    }

    return overrides
  }

  const save = async () => {
    const promptToSave = promptName.trim() || DEFAULT_PROMPT
    const sentDraft = promptDraft
    if (sentDraft != null) {
      await savePromptDraft(queryClient, promptToSave, bookLabel, sentDraft)
    }

    await updateConfig.mutateAsync({ label: bookLabel, config: buildOverrides() })
    setDirty({})
    // Saving acknowledges only the draft sent; typing during Save stays unsaved.
    setPromptDraft((current) => current === sentDraft ? null : current)
    resetMarkedTabs()
  }

  const isDirty = Object.keys(dirty).length > 0 || promptDraft != null
  const dirtyTabs = [...markedTabs, ...(promptDraft != null ? [dialog ? INSTRUCTION_TAB : OPTIONS_TAB] : [])].filter(
    (tabKey, index, all) => all.indexOf(tabKey) === index,
  )
  useStageSettingsBar({
    stage: "easy-read",
    bookLabel,
    dirty: isDirty,
    dirtyTabs,
    saving: updateConfig.isPending,
    save,
    showSaveOnly: true,
  })

  const selectedPrompt = promptName.trim() || DEFAULT_PROMPT
  const instructionName = t`Easy Read writing`
  const instructionHelp = t`Rewrites each text in Easy Read.`

  // Outside the settings dialog (the older settings page) there is one tab: options and
  // the instruction stay on one page, as before.
  const showOptions = tab === OPTIONS_TAB
  const showInstruction = dialog ? tab === INSTRUCTION_TAB : true

  return (
    <div className={dialog ? "h-full" : "flex h-full flex-col gap-6 p-4"}>
      {showOptions && (
        <SettingsGroups>
          <SettingsGroup title={t`Easy Read`}>
            <NumberRow
              id={STEP_SETTINGS_ANCHORS.easyReadBatchSize}
              label={t`Texts per request`}
              help={t`How many texts the AI rewrites at once.`}
              value={batchSize}
              onChange={(value) => {
                setBatchSize(value)
                markDirty("easy_read")
              }}
              min={1}
              placeholder={DEFAULT_BATCH_SIZE}
            />
            <SettingsRow
              id={STEP_SETTINGS_ANCHORS.easyReadTemplate}
              label={t`Instruction to use`}
              help={t`Pick another instruction file if your project has one.`}
              control={(ids) => (
                <Input
                  id={ids.controlId}
                  value={promptName}
                  onChange={(event) => {
                    setPromptName(event.target.value)
                    markDirty("easy_read")
                  }}
                  placeholder={DEFAULT_PROMPT}
                  aria-describedby={ids.helpId}
                  className={cn(SD_INPUT, "w-60")}
                />
              )}
            />
          </SettingsGroup>
          {dialog && (
            <SettingsGroup title={t`AI instructions`} note={t`What the AI is told at each part`}>
              <OpenRow
                tab={INSTRUCTION_TAB}
                label={instructionName}
                help={instructionHelp}
                pill={
                  <InstructionPill
                    promptName={selectedPrompt}
                    bookLabel={bookLabel}
                    model={easyRead.model}
                    draft={promptDraft}
                  />
                }
              />
            </SettingsGroup>
          )}
        </SettingsGroups>
      )}

      {showInstruction && (
        <div className={dialog ? "h-full" : "min-h-0 flex-1"}>
          <InstructionView
            name={instructionName}
            help={dialog ? undefined : instructionHelp}
            promptName={selectedPrompt}
            bookLabel={bookLabel}
            title={instructionName}
            description={instructionHelp}
            draft={promptDraft}
            task="easy_read"
            model={easyRead.model}
            onModelChange={easyRead.onModelChange}
            maxRetries={easyRead.maxRetries}
            onMaxRetriesChange={easyRead.onMaxRetriesChange}
            onContentChange={(content, modelId) => setPromptDraft(toPromptDraft(content, modelId))}
          />
        </div>
      )}
    </div>
  )
}
