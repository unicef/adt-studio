import { useEffect, useState } from "react"
import Editor from "@monaco-editor/react"
import { GitCompare, RotateCcw } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { DEFAULT_LLM_MAX_RETRIES } from "@adt/types"
import type { PromptResponse } from "@/api/client"
import { api } from "@/api/client"
import { PromptVersionHistory } from "@/components/pipeline/stages/book/GlobalPromptsSettings/PromptVersionHistory"
import { Trans, useLingui } from "@lingui/react/macro"
import { LLM_MODEL_GROUPS, ModelSelect } from "../ModelSelect"
import { PromptLiquidGuideDialog } from "./PromptLiquidGuideDialog"
import {
  configurePromptEditor,
  PROMPT_EDITOR_LANGUAGE,
  PROMPT_EDITOR_OPTIONS,
  promptEditorTheme,
} from "./promptEditor"
import {
  promptModelForSelectedModel,
  promptNameForSelectedModel,
} from "./promptModel"
import type { PromptViewerProps } from "./types"
import { useEffectiveDefaultModel } from "@/hooks/use-effective-default-model"
import { useIsDarkMode } from "@/hooks/use-dark-mode"
import { useEffectiveBasePromptModel } from "@/hooks/use-effective-base-prompt-model"
import { useRestoreDefaults } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { cn } from "@/lib/utils"
import { invalidateTaskPromptReads, taskPromptQueryKey } from "@/hooks/task-prompt-query"

export function PromptViewer({
  promptName,
  bookLabel,
  title,
  description,
  draft: externalDraft,
  model,
  onModelChange,
  onContentChange,
  maxRetries,
  onMaxRetriesChange,
  modelPlaceholder,
  modelGroups = LLM_MODEL_GROUPS,
  enabled = true,
  hideModel = false,
  readOnly = false,
  variant = "page",
  modelReadOnly = false,
  task,
  reviewContext,
  draftDefaultStrategy,
}: PromptViewerProps) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const isDark = useIsDarkMode()
  const effectiveDefaultModel = useEffectiveDefaultModel(bookLabel)
  const effectiveBasePromptModel = useEffectiveBasePromptModel(bookLabel)
  // A task read lets the API resolve the model the task runs with (its own,
  // an inherited task's, or the default) instead of this client. Without a
  // picker, `model` is the owning task's unsaved model field; with no `model`
  // at all the editor has no such field and the persisted config is read.
  const taskRead = task && bookLabel ? { task, bookLabel, draftModel: model === undefined ? undefined : model.trim() } : null

  const { data: promptData, isLoading, isFetching } = useQuery({
    queryKey: taskRead
      ? taskPromptQueryKey(promptName, taskRead.bookLabel, taskRead.task, taskRead.draftModel, reviewContext, draftDefaultStrategy)
      : ["prompts", promptName, bookLabel, hideModel ? null : promptModelForSelectedModel(model, effectiveBasePromptModel)],
    queryFn: () => taskRead
      ? api.getTaskPrompt(promptName, taskRead.bookLabel, taskRead.task, taskRead.draftModel, reviewContext, draftDefaultStrategy)
      : api.getPrompt(promptName, bookLabel, hideModel ? null : promptModelForSelectedModel(model, effectiveBasePromptModel)),
    enabled,
  })
  // The variant drafts, Save, Versions and Reset target: for a task read the
  // model the task requests, even when its text resolved from the base prompt
  // (also for a prompt without its own picker, which runs with its task's model).
  const promptModelId = taskRead
    ? promptData?.input?.model.promptModelId ?? null
    : hideModel
      ? null
      : promptModelForSelectedModel(model, effectiveBasePromptModel)
  const resolvedModelPlaceholder = modelPlaceholder
    ?? (taskRead ? promptData?.input?.model.effective : undefined)
    ?? effectiveDefaultModel

  const [draft, setDraft] = useState<string | null>(null)
  const [isHistoryOpen, setIsHistoryOpen] = useState(false)

  useEffect(() => {
    setDraft(null)
  }, [promptData?.content, promptModelId])

  const currentContent = promptData?.content ?? ""
  const externalDraftContent = externalDraft?.modelId === promptModelId ? externalDraft.content : null
  const displayDraft = draft ?? externalDraftContent
  const displayContent = displayDraft ?? currentContent
  const hasUnsavedPromptDraft = displayDraft != null && displayDraft !== currentContent
  const hasBookPromptOverride = bookLabel != null && promptData?.source === "book"
  const expectedModelPromptName = promptModelId
    ? promptNameForSelectedModel(promptName, promptModelId, effectiveBasePromptModel)
    : null

  // A prompt without its own picker (or whose picker only shows another step's model) runs with its task's model, which changes
  // elsewhere (the owning step's model field). Once the task read for the
  // current field has settled, an unsaved draft keyed to the previous model is
  // carried to the model now requested: it stays visible and Save writes what runs.
  const settledHiddenTarget = taskRead && (hideModel || modelReadOnly) && promptData?.input && !isFetching ? promptModelId : undefined
  useEffect(() => {
    if (settledHiddenTarget === undefined || externalDraft == null || externalDraft.modelId === settledHiddenTarget) return
    onContentChange?.(externalDraft.content === currentContent ? null : externalDraft.content, settledHiddenTarget)
  }, [settledHiddenTarget, externalDraft, currentContent, onContentChange])

  const isUsingModelFallback = Boolean(
    promptModelId
      && promptData?.content != null
      && promptData.resolvedName !== expectedModelPromptName
  )

  const onChange = (value: string) => {
    setDraft(value)
    onContentChange?.(value === currentContent ? null : value, promptModelId)
  }

  const handleModelChange = (nextModel: string) => {
    if (
      hasUnsavedPromptDraft
      && !window.confirm(t`Discard unsaved prompt changes?`)
    ) {
      return
    }

    const nextPromptModelId = promptModelForSelectedModel(nextModel, effectiveBasePromptModel)
    setDraft(null)
    onContentChange?.(null, nextPromptModelId)
    onModelChange?.(nextModel)
  }

  const handleCurrentVersionChanged = async (
    changedPromptName: string,
    changedModelId: string | null,
    prompt: PromptResponse,
  ) => {
    if (changedPromptName === promptName && changedModelId === promptModelId) {
      setDraft(null)
      onContentChange?.(null, promptModelId)
    }

    queryClient.setQueryData(["prompts", changedPromptName, bookLabel, changedModelId], prompt)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["prompts", changedPromptName, bookLabel, changedModelId] }),
      queryClient.invalidateQueries({ queryKey: ["prompt-versions", changedPromptName, changedModelId, bookLabel] }),
      ...(taskRead ? [invalidateTaskPromptReads(queryClient, bookLabel)] : []),
    ])
  }

  const resetBookPrompt = async () => {
    if (!bookLabel) return
    if (
      hasUnsavedPromptDraft
      && !window.confirm(t`Discard unsaved prompt changes?`)
    ) {
      return
    }

    const resetPrompt = await api.resetPrompt(promptName, promptModelId, bookLabel)
    setDraft(null)
    onContentChange?.(null, promptModelId)
    queryClient.setQueryData(["prompts", promptName, bookLabel, promptModelId], resetPrompt)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["prompts", promptName, bookLabel, promptModelId] }),
      queryClient.invalidateQueries({ queryKey: ["prompt-versions", promptName, promptModelId, bookLabel] }),
      ...(taskRead ? [invalidateTaskPromptReads(queryClient, bookLabel)] : []),
    ])
  }

  useRestoreDefaults(
    `prompt:${promptName}`,
    variant === "dialog" && hasBookPromptOverride && !readOnly
      ? {
          description: t`This AI instruction goes back to the default text. The old text stays in Versions.`,
          run: resetBookPrompt,
        }
      : null,
  )

  const editorBody = isLoading ? (
    <div className="p-4 text-sm text-muted-foreground">
      <Trans>Loading prompt...</Trans>
    </div>
  ) : promptData?.content != null ? (
    <Editor
      value={displayContent}
      language={PROMPT_EDITOR_LANGUAGE}
      theme={promptEditorTheme(isDark, variant === "dialog")}
      beforeMount={configurePromptEditor}
      height="100%"
      width="100%"
      onChange={(value) => onChange(value ?? "")}
      options={{
        ...PROMPT_EDITOR_OPTIONS,
        readOnly,
      }}
    />
  ) : (
    <div className="p-4 text-sm text-muted-foreground">
      <Trans>Prompt template not found.</Trans>
    </div>
  )

  if (variant === "dialog") {
    return (
      <div className="flex h-full min-h-0 w-full flex-col gap-6">
        <div className="flex shrink-0 items-end gap-3">
          {!hideModel && (
            <div className="flex w-[260px] flex-col gap-1.5">
              <Label className="text-[13px] font-medium">{t`AI model`}</Label>
              <ModelSelect
                value={model ?? ""}
                onChange={handleModelChange}
                placeholder={resolvedModelPlaceholder}
                groups={modelGroups}
                disabled={modelReadOnly}
                className="w-full"
                inputClassName="h-9 rounded-lg text-[14px]"
              />
            </div>
          )}
          {!hideModel && onMaxRetriesChange && (
            <div className="flex w-[88px] flex-col gap-1.5">
              <Label htmlFor={`attempts-${promptName}`} className="text-[13px] font-medium">{t`Attempts`}</Label>
              <Input
                id={`attempts-${promptName}`}
                type="number"
                min={0}
                value={maxRetries ?? ""}
                onChange={(e) => onMaxRetriesChange(e.target.value)}
                placeholder={String(DEFAULT_LLM_MAX_RETRIES)}
                disabled={modelReadOnly}
                className="h-9 rounded-lg text-[14px] md:text-[14px]"
              />
            </div>
          )}
          {!hideModel && isUsingModelFallback && expectedModelPromptName && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge
                  variant="outline"
                  className="mb-2 h-6 cursor-help border-amber-200 bg-amber-50 px-2 text-[11px] font-medium text-amber-800 hover:bg-amber-50"
                >
                  <Trans>Using fallback</Trans>
                </Badge>
              </TooltipTrigger>
              <TooltipContent side="bottom" align="start" sideOffset={6} variant="light" className="block max-w-[320px] space-y-1.5 p-3 text-left">
                <p className="text-xs font-medium text-foreground">
                  <Trans>Model-specific prompt not found</Trans>
                </p>
                <p className="text-xs leading-5 text-muted-foreground">
                  <Trans>
                    This model is using the base prompt because {expectedModelPromptName} does not exist yet. Saving changes while this model is selected will create a prompt variant for it.
                  </Trans>
                </p>
              </TooltipContent>
            </Tooltip>
          )}
          <div className="min-w-0 flex-1" />
          {bookLabel && (
            <Button
              type="button"
              variant={isHistoryOpen ? "secondary" : "outline"}
              className="h-9 rounded-lg px-3.5 text-[14px] font-medium"
              aria-pressed={isHistoryOpen}
              onClick={() => setIsHistoryOpen((isOpen) => !isOpen)}
            >
              <Trans>Versions</Trans>
            </Button>
          )}
          <PromptLiquidGuideDialog promptName={promptName} content={displayContent} look="dialog" />
        </div>

        <div
          className={cn(
            "min-h-0 flex-1 overflow-hidden rounded-[10px] border bg-muted pt-2",
          )}
        >
          {bookLabel && isHistoryOpen ? (
            <ResizablePanelGroup
              orientation="horizontal"
              defaultLayout={{ promptEditorBody: 55, promptVersions: 45 }}
              className="min-h-0"
            >
              <ResizablePanel id="promptEditorBody" defaultSize="55%" minSize="320px">
                {editorBody}
              </ResizablePanel>
              <ResizableHandle withHandle />
              <ResizablePanel id="promptVersions" defaultSize="45%" minSize="300px" maxSize="65%">
                <div className="h-full bg-background">
                  <PromptVersionHistory
                    promptName={promptName}
                    bookLabel={bookLabel}
                    modelId={promptModelId}
                    currentContent={currentContent}
                    editedContent={displayContent}
                    disabled={isLoading || promptData?.content == null}
                    hasUnsavedChanges={hasUnsavedPromptDraft}
                    onCurrentVersionChanged={handleCurrentVersionChanged}
                  />
                </div>
              </ResizablePanel>
            </ResizablePanelGroup>
          ) : (
            editorBody
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 w-full max-w-none flex-col gap-3 p-4">
      <div className="shrink-0 space-y-1">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-foreground">
          {title}
        </h3>
        <p className="max-w-4xl text-xs leading-5 text-muted-foreground">
          {description}
        </p>
      </div>

      <div className="flex min-h-[560px] w-full flex-1 flex-col overflow-hidden rounded-md border bg-background">
        <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b bg-muted/20 px-3 py-2">
          {!hideModel && (
            <>
              <div className="flex min-w-72 flex-1 items-center gap-2 sm:max-w-[28rem]">
                <Label className="shrink-0 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  {t`Model`}
                </Label>
                <ModelSelect
                  value={model ?? ""}
                  onChange={handleModelChange}
                  placeholder={resolvedModelPlaceholder}
                  groups={modelGroups}
                  className="min-w-0 flex-1"
                  inputClassName="h-9 text-xs"
                />
              </div>

              {onMaxRetriesChange && (
                <div className="flex items-center gap-2">
                  <Label className="shrink-0 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                    {t`Retries`}
                  </Label>
                  <Input
                    type="number"
                    min={0}
                    value={maxRetries ?? ""}
                    onChange={(e) => onMaxRetriesChange(e.target.value)}
                    placeholder={String(DEFAULT_LLM_MAX_RETRIES)}
                    className="h-9 w-20 text-xs"
                  />
                </div>
              )}

              {isUsingModelFallback && expectedModelPromptName && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Badge
                      variant="outline"
                      className="h-6 cursor-help border-amber-200 bg-amber-50 px-2 text-[11px] font-medium text-amber-800 hover:bg-amber-50"
                    >
                      <Trans>Using fallback</Trans>
                    </Badge>
                  </TooltipTrigger>
                  <TooltipContent
                    side="bottom"
                    align="start"
                    sideOffset={6}
                    variant="light"
                    className="block max-w-[320px] space-y-1.5 p-3 text-left"
                  >
                    <p className="text-xs font-medium text-foreground">
                      <Trans>Model-specific prompt not found</Trans>
                    </p>
                    <p className="text-xs leading-5 text-muted-foreground">
                      <Trans>
                        This model is using the base prompt because {expectedModelPromptName} does not exist yet. Saving changes while this model is selected will create a prompt variant for it.
                      </Trans>
                    </p>
                  </TooltipContent>
                </Tooltip>
              )}
            </>
          )}

          <div className="ml-auto">
            {hasBookPromptOverride && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mr-2 h-8"
                onClick={resetBookPrompt}
              >
                <RotateCcw className="size-4" />
                <Trans>Reset</Trans>
              </Button>
            )}
            {bookLabel && (
              <Button
                type="button"
                variant={isHistoryOpen ? "secondary" : "outline"}
                size="sm"
                className="mr-2 h-8"
                aria-pressed={isHistoryOpen}
                onClick={() => setIsHistoryOpen((isOpen) => !isOpen)}
              >
                <GitCompare className="size-4" />
                <Trans>Versions</Trans>
              </Button>
            )}
            <PromptLiquidGuideDialog promptName={promptName} content={displayContent} />
          </div>
        </div>

        <div className="min-h-[520px] flex-1 overflow-hidden">
          {bookLabel && isHistoryOpen ? (
            <ResizablePanelGroup
              orientation="horizontal"
              defaultLayout={{ promptEditorBody: 58, promptVersions: 42 }}
              className="min-h-0"
            >
              <ResizablePanel
                id="promptEditorBody"
                defaultSize="58%"
                minSize="450px"
              >
                {editorBody}
              </ResizablePanel>

              <ResizableHandle withHandle />

              <ResizablePanel
                id="promptVersions"
                defaultSize="42%"
                minSize="360px"
                maxSize="65%"
              >
                <PromptVersionHistory
                  promptName={promptName}
                  bookLabel={bookLabel}
                  modelId={promptModelId}
                  currentContent={currentContent}
                  editedContent={displayContent}
                  disabled={isLoading || promptData?.content == null}
                  hasUnsavedChanges={hasUnsavedPromptDraft}
                  onCurrentVersionChanged={handleCurrentVersionChanged}
                />
              </ResizablePanel>
            </ResizablePanelGroup>
          ) : (
            editorBody
          )}
        </div>
      </div>
    </div>
  )
}
