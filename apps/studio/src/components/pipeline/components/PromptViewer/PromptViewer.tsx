import { useEffect, useRef, useState } from "react"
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
import type { PromptFamilyRestoreTarget, PromptRevision } from "@adt/types"
import type { PromptResponse } from "@/api/client"
import { api, apiErrorStatus } from "@/api/client"
import { toast } from "@/components/ui/sonner"
import { PromptVersionHistory } from "@/components/pipeline/stages/book/GlobalPromptsSettings/PromptVersionHistory"
import { Trans, useLingui } from "@lingui/react/macro"
import { LLM_MODEL_GROUPS, ModelSelect } from "../ModelSelect"
import { PromptLiquidGuideDialog } from "./PromptLiquidGuideDialog"
import { PromptConflictReview, PromptFamilyFacts, type PromptConflictReviewState } from "./PromptConflictReview"
import { PromptWriteNotSettledError, settledPromptWrite } from "./promptDraftSave"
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
import type { PromptDraft, PromptViewerProps } from "./types"
import { useEffectiveDefaultModel } from "@/hooks/use-effective-default-model"
import { useIsDarkMode } from "@/hooks/use-dark-mode"
import { useEffectiveBasePromptModel } from "@/hooks/use-effective-base-prompt-model"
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
  task,
  reviewContext,
  draftDefaultStrategy,
  conflict,
  onConflictReviewed,
  onRevisionConflict,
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
  // SPEC-0011 D: the revision the local draft was typed on (parent-owned drafts carry their own).
  const [localDraftRevision, setLocalDraftRevision] = useState<PromptRevision | undefined>(undefined)
  const [isHistoryOpen, setIsHistoryOpen] = useState(false)

  useEffect(() => {
    setDraft(null)
    setLocalDraftRevision(undefined)
  }, [promptData?.content, promptModelId])

  const currentContent = promptData?.content ?? ""
  const externalDraftContent = externalDraft?.modelId === promptModelId ? externalDraft.content : null
  const displayDraft = draft ?? externalDraftContent
  const displayContent = displayDraft ?? currentContent
  const hasUnsavedPromptDraft = displayDraft != null && displayDraft !== currentContent
  const hasBookPromptOverride = bookLabel != null && promptData?.source === "book"
  // SPEC-0011 §150 (E, bounded): a managed book family says itself whether a book edit is active:
  // a materialized family whose selection is a version (saved, migrated or restored). Inherit is
  // the default, and an unresolved family selects nothing (its conflict block stays).
  const managedFamily = bookLabel != null ? promptData?.family : undefined
  const hasActiveBookEdit = managedFamily?.state === "materialized" && managedFamily.selection?.kind === "version"
  // Without an active edit, Reset stays reachable (below the toolbar, its own label) where D offers it as the
  // way back: a never-materialized family showing a book prompt file, and an unresolved family (whose
  // conflict text names Reset). It claims no active version; inherit needs none.
  const showManagedReset = !hasActiveBookEdit && (
    (managedFamily?.state === "legacy" && hasBookPromptOverride) || managedFamily?.state === "unresolved"
  )
  // SPEC-0011 D: the revision this editor loaded, and the one an unsaved draft
  // was typed on. A draft keeps its revision through later reads (another
  // client's text arriving does not make the draft writable over it).
  const loadedRevision = promptData?.revision
  const heldDraftRevision = externalDraftContent != null
    ? externalDraft?.revision
    : draft != null ? localDraftRevision : undefined
  const expectedRevision = hasUnsavedPromptDraft ? heldDraftRevision : loadedRevision
  // What a late Reset, Restore or conflict review answer is checked against.
  const shownParentDraft = externalDraftContent != null && hasUnsavedPromptDraft ? externalDraft ?? null : null
  const latest = useRef({ bookLabel, promptName, promptModelId, draft: null as string | null, parentDraft: null as PromptDraft | null })
  latest.current = { bookLabel, promptName, promptModelId, draft: hasUnsavedPromptDraft ? displayDraft : null, parentDraft: shownParentDraft }
  const expectedModelPromptName = promptModelId
    ? promptNameForSelectedModel(promptName, promptModelId, effectiveBasePromptModel)
    : null

  // A prompt without its own picker runs with its task's model, which changes
  // elsewhere (the owning step's model field). Once the task read for the
  // current field has settled, an unsaved draft keyed to the previous model is
  // carried to the model now requested: it stays visible and Save writes what runs.
  const settledHiddenTarget = taskRead && hideModel && promptData?.input && !isFetching ? promptModelId : undefined
  useEffect(() => {
    if (settledHiddenTarget === undefined || externalDraft == null || externalDraft.modelId === settledHiddenTarget) return
    onContentChange?.(externalDraft.content === currentContent ? null : externalDraft.content, settledHiddenTarget, externalDraft.revision)
  }, [settledHiddenTarget, externalDraft, currentContent, onContentChange])

  const isUsingModelFallback = Boolean(
    promptModelId
      && promptData?.content != null
      && promptData.resolvedName !== expectedModelPromptName
  )

  const onChange = (value: string) => {
    setDraft(value)
    setLocalDraftRevision(expectedRevision)
    onContentChange?.(value === currentContent ? null : value, promptModelId, expectedRevision)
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
    prompt: PromptResponse | null,
    changedBookLabel?: string,
  ) => {
    // Restore starts only without an unsaved draft: a draft typed while it was
    // answered, or an editor now showing another book, prompt or model, is kept.
    const now = latest.current
    if (changedBookLabel === now.bookLabel && changedPromptName === now.promptName && changedModelId === now.promptModelId && now.draft == null) {
      setDraft(null)
      onContentChange?.(null, promptModelId)
    }

    setOperationConflict(null)
    if (prompt) queryClient.setQueryData(["prompts", changedPromptName, bookLabel, changedModelId], prompt)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["prompts", changedPromptName, bookLabel, changedModelId] }),
      queryClient.invalidateQueries({ queryKey: ["prompt-versions", changedPromptName, changedModelId, bookLabel] }),
      ...(taskRead ? [invalidateTaskPromptReads(queryClient, bookLabel)] : []),
    ])
  }

  // A refused Reset or Restore without a draft: show what is saved now, so a
  // new attempt is made against the text on screen (it has no draft to keep).
  const reloadShownPrompt = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["prompts", promptName, bookLabel, promptModelId] }),
    queryClient.invalidateQueries({ queryKey: ["prompt-versions", promptName, promptModelId, bookLabel] }),
    ...(taskRead ? [invalidateTaskPromptReads(queryClient, bookLabel)] : []),
  ])
  const isRevisionRefusal = (error: unknown) => error instanceof PromptWriteNotSettledError || apiErrorStatus(error) === 409 || apiErrorStatus(error) === 428

  // SPEC-0011 D: a Reset or Restore without a draft that was not settled (or an
  // outside file chosen for Restore, which always needs acceptance). It is
  // reviewed like a refused Save; the explicit action in that review repeats
  // exactly this operation and target on the revision reviewed, accepting the
  // outside changes that review showed (an outside file: always). It belongs to
  // the editor context it was made in and is not shown once a draft is typed.
  // A target previewed at `previewRevision` is reviewed only at that revision.
  type OperationConflict =
    | { operation: "reset" }
    | { operation: "restore"; target: PromptFamilyRestoreTarget; previewRevision?: PromptRevision; content?: string }
  const [operationConflict, setOperationConflict] = useState<{ conflict: OperationConflict; message: string; bookLabel?: string; promptName: string; promptModelId: string | null } | null>(null)
  const shownOperationConflict = operationConflict
    && operationConflict.bookLabel === bookLabel && operationConflict.promptName === promptName && operationConflict.promptModelId === promptModelId
    && !hasUnsavedPromptDraft ? operationConflict : null
  const noteOperationConflict = (conflict: OperationConflict, sent: typeof latest.current, error: unknown) => {
    if (!isRevisionRefusal(error) || sent.draft != null) return
    const message = error instanceof Error ? error.message : String(error)
    setOperationConflict({ conflict, message, bookLabel: sent.bookLabel, promptName: sent.promptName, promptModelId: sent.promptModelId })
  }

  // SPEC-0011 D conflict recovery: "Review latest" reads the prompt this editor
  // shows (same book, prompt, model and task context) and presents it beside
  // the exact draft shown. Keeping that draft is bound to both: any newer
  // typing or context change in between requires a new review.
  const [review, setReview] = useState<PromptConflictReviewState | null>(null)
  const reviewRun = useRef<{
    id: number
    draft: PromptDraft | null
    operation: OperationConflict | null
    bookLabel?: string
    promptName: string
    promptModelId: string | null
    revision?: PromptRevision
    acceptLegacyChanges?: boolean
  } | null>(null)
  const reviewBound = (run: NonNullable<typeof reviewRun.current>) => {
    const now = latest.current
    const sameDraft = run.draft ? now.parentDraft === run.draft : now.draft == null && now.parentDraft == null
    return sameDraft && now.bookLabel === run.bookLabel && now.promptName === run.promptName && now.promptModelId === run.promptModelId
  }
  const reviewLatest = async (requested?: OperationConflict) => {
    const shown = requested ? null : latest.current.parentDraft
    const operation = requested ?? (shown ? null : shownOperationConflict?.conflict ?? null)
    if (!shown && !operation) return
    const run = { id: (reviewRun.current?.id ?? 0) + 1, draft: shown, operation, bookLabel, promptName, promptModelId }
    reviewRun.current = run
    setReview({ status: "loading" })
    let current: PromptResponse
    try {
      current = taskRead
        ? await api.getTaskPrompt(promptName, taskRead.bookLabel, taskRead.task, taskRead.draftModel, reviewContext, draftDefaultStrategy)
        : await api.getPrompt(promptName, bookLabel, hideModel ? null : promptModelForSelectedModel(model, effectiveBasePromptModel))
    } catch (error) {
      if (reviewRun.current === run) setReview({ status: "error", message: error instanceof Error ? error.message : String(error) })
      return
    }
    if (reviewRun.current !== run) return
    const currentModelId = taskRead ? current.input?.model.promptModelId ?? null : run.promptModelId
    if (!reviewBound(run) || currentModelId !== (run.draft ? run.draft.modelId : run.promptModelId)) {
      setReview({ status: "stale" })
      return
    }
    if (current.revision === undefined) {
      setReview({ status: "error", message: t`The latest prompt could not be verified. Try again.` })
      return
    }
    if (run.operation?.operation === "restore" && run.operation.previewRevision !== undefined && run.operation.previewRevision !== current.revision) {
      setReview({ status: "error", message: t`This version changed after it was shown. Choose it again in Versions.` })
      return
    }
    // Only outside changes this review shows can be accepted, and only for the reviewed
    // revision; restoring an outside file is itself accepting one.
    const restoresOutsideFile = run.operation?.operation === "restore" && run.operation.target.kind === "legacy"
    reviewRun.current = { ...run, revision: current.revision, acceptLegacyChanges: current.family?.diverged === true || restoresOutsideFile }
    setReview({
      status: "ready",
      action: run.draft ? "keep" : run.operation?.operation ?? "reset",
      latestContent: current.content,
      draftContent: run.draft?.content ?? (run.operation?.operation === "restore" ? run.operation.content ?? null : null),
      ...(current.family ? { family: current.family } : {}),
    })
  }
  const keepReviewedDraft = async () => {
    const run = reviewRun.current
    if (!run?.revision) return
    if (!reviewBound(run)) {
      setReview({ status: "stale" })
      return
    }
    reviewRun.current = null
    setReview(null)
    if (run.draft) {
      onConflictReviewed?.(run.draft, run.revision, run.acceptLegacyChanges === true)
      return
    }
    if (!run.operation || !run.bookLabel) return
    // The explicit action of this review: the same operation and target, on the reviewed revision.
    const acceptance = run.acceptLegacyChanges ? { acceptLegacyChanges: true as const } : {}
    const sent = latest.current
    try {
      const written = settledPromptWrite(run.operation.operation === "reset"
        ? await api.resetFamilyPrompt(run.promptName, run.bookLabel, run.promptModelId, { expectedRevision: run.revision, ...acceptance })
        : await api.restoreFamilyPromptTarget(run.promptName, run.bookLabel, run.promptModelId, run.revision, run.operation.target, acceptance.acceptLegacyChanges))
      setOperationConflict(null)
      await handleCurrentVersionChanged(run.promptName, run.promptModelId, written.prompt, run.bookLabel)
      if (run.operation.operation === "restore") toast.success(t`Prompt version selected.`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
      noteOperationConflict(run.operation, sent, error)
      if (isRevisionRefusal(error) && sent.draft == null) await reloadShownPrompt()
    }
  }
  const cancelReview = () => {
    reviewRun.current = null
    setReview(null)
  }
  const showConflict = conflict != null && shownParentDraft != null
  const conflictMessage = showConflict ? conflict.message : shownOperationConflict?.message ?? null

  const resetBookPrompt = async () => {
    if (!bookLabel) return
    if (
      hasUnsavedPromptDraft
      && !window.confirm(t`Discard unsaved prompt changes?`)
    ) {
      return
    }

    const sent = latest.current
    let resetPrompt: PromptResponse | null
    try {
      // A managed family's Use default is classified before anything is cleared or cached.
      resetPrompt = expectedRevision === undefined
        ? await api.resetPrompt(promptName, promptModelId, bookLabel)
        : settledPromptWrite(await api.resetFamilyPrompt(promptName, bookLabel, promptModelId, { expectedRevision })).prompt
    } catch (error) {
      // Not settled (refused, unknown, or reset while the files changed): the text and any draft stay.
      const message = error instanceof Error ? error.message : String(error)
      toast.error(message)
      if (isRevisionRefusal(error)) {
        // A draft keeps its revision and is reviewed like a refused Save; without one, reload and offer review.
        if (sent.parentDraft) onRevisionConflict?.(sent.parentDraft, message)
        else if (sent.draft == null) {
          noteOperationConflict({ operation: "reset" }, sent, error)
          await reloadShownPrompt()
        }
      }
      return
    }
    setOperationConflict(null)
    // Only the draft this Reset discarded is cleared, in the editor it was sent from.
    const now = latest.current
    if (now.bookLabel === sent.bookLabel && now.promptName === sent.promptName && now.promptModelId === sent.promptModelId && now.draft === sent.draft) {
      setDraft(null)
      onContentChange?.(null, promptModelId)
    }
    if (resetPrompt) queryClient.setQueryData(["prompts", promptName, bookLabel, promptModelId], resetPrompt)
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["prompts", promptName, bookLabel, promptModelId] }),
      queryClient.invalidateQueries({ queryKey: ["prompt-versions", promptName, promptModelId, bookLabel] }),
      ...(taskRead ? [invalidateTaskPromptReads(queryClient, bookLabel)] : []),
    ])
  }

  const editorBody = isLoading ? (
    <div className="p-4 text-sm text-muted-foreground">
      <Trans>Loading prompt...</Trans>
    </div>
  ) : promptData?.content != null ? (
    <Editor
      value={displayContent}
      language={PROMPT_EDITOR_LANGUAGE}
      theme={promptEditorTheme(isDark)}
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

              {isUsingModelFallback && expectedModelPromptName && !managedFamily && (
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
            {hasBookPromptOverride && !managedFamily && (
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

        {(hasActiveBookEdit || showManagedReset) && (
          <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-3 py-1.5 text-xs text-muted-foreground">
            {hasActiveBookEdit ? (
              <>
                <span><Trans>Using your edit.</Trans></span>
                <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={resetBookPrompt}>
                  <Trans>Use default</Trans>
                </Button>
              </>
            ) : (
              <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={resetBookPrompt}>
                <Trans>Reset</Trans>
              </Button>
            )}
          </div>
        )}
        {promptData?.family?.state === "unresolved" && (
          <div className="shrink-0 border-b px-3 py-2">
            <PromptFamilyFacts family={promptData.family} />
          </div>
        )}
        {conflictMessage != null && (
          <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <span className="min-w-0 flex-1">{conflictMessage}</span>
            <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => void reviewLatest()}>
              <Trans>Review latest</Trans>
            </Button>
          </div>
        )}
        <PromptConflictReview
          state={review}
          onCancel={cancelReview}
          onKeep={() => void keepReviewedDraft()}
          onReviewAgain={() => void reviewLatest(reviewRun.current?.operation ?? undefined)}
        />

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
                  expectedRevision={loadedRevision}
                  onCurrentVersionChanged={handleCurrentVersionChanged}
                  onCurrentVersionChangedUnread={(changedPromptName, changedModelId, changedBookLabel) => handleCurrentVersionChanged(changedPromptName, changedModelId, null, changedBookLabel)}
                  family={promptData?.family}
                  onReloadLatest={() => { if (latest.current.draft == null) void reloadShownPrompt() }}
                  onReviewRestore={(target, previewRevision, content) => {
                    if (latest.current.draft == null) void reviewLatest({ operation: "restore", target, previewRevision, content })
                  }}
                  onActivateRefused={(error, target) => {
                    // Restore starts only without a draft: show what is saved now, and offer review.
                    const sent = latest.current
                    if (target) noteOperationConflict({ operation: "restore", target }, sent, error)
                    if (isRevisionRefusal(error) && sent.draft == null) void reloadShownPrompt()
                  }}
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
