import { useEffect, useMemo, useState } from "react"
import { CheckCircle2, GitCompare } from "lucide-react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { PromptFamilyReadState, PromptFamilyRequestContext, PromptFamilyRestoreEntry, PromptFamilyRestoreTarget, PromptRevision } from "@adt/types"
import type { PromptResponse, PromptVersionSummary } from "@/api/client"
import { api } from "@/api/client"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/sonner"
import { cn } from "@/lib/utils"
import { Trans, useLingui } from "@lingui/react/macro"
import { buildPromptLineDiff, type PromptDiffRow } from "./promptVersionDiff"
import { settledPromptWrite } from "@/components/pipeline/components/PromptViewer/promptDraftSave"
import { PromptLegacySourceLabel } from "@/components/pipeline/components/PromptViewer/PromptConflictReview"

// eslint-disable-next-line lingui/no-unlocalized-strings -- Internal selection key, not user-visible copy.
const UNSAVED_VERSION_KEY = "__unsaved__"

type PromptVersionHistoryProps = {
  promptName: string
  bookLabel?: string
  modelId: string | null
  currentContent: string
  editedContent: string
  disabled: boolean
  hasUnsavedChanges: boolean
  /** SPEC-0011 D: the revision the editor loaded, sent with "Use as current" (none: not sent). */
  expectedRevision?: PromptRevision
  /** Called after "Use as current" is refused or not settled (the error is still shown here); `target` for a managed family. */
  onActivateRefused?: (error: unknown, target?: PromptFamilyRestoreTarget) => void
  /**
   * SPEC-0011 D: the family state the editor loaded (qualified read). With it,
   * the history is the family's Restore inventory: every retained version and
   * every outside file, each by its own target.
   */
  family?: PromptFamilyReadState
  /**
   * SPEC-0011 D: an outside file was chosen for Restore. Restoring one always
   * accepts outside changes, so it only starts the editor's explicit review of
   * this exact target, previewed at `revision` with `content`.
   */
  onReviewRestore?: (target: PromptFamilyRestoreTarget, revision: PromptRevision, content: string) => void
  /** SPEC-0011 D: reload the prompt the editor shows (offered only without unsaved changes). */
  onReloadLatest?: () => void
  className?: string
  onCurrentVersionChanged: (
    promptName: string,
    modelId: string | null,
    prompt: PromptResponse,
    bookLabel?: string,
  ) => Promise<void> | void
  /** SPEC-0011 D: a book family Restore settled, but its later read did not come back (nothing to cache). */
  onCurrentVersionChangedUnread?: (promptName: string, modelId: string | null, bookLabel?: string) => Promise<void> | void
}

type ActivatePromptVersionVariables = {
  promptName: string
  bookLabel?: string
  modelId: string | null
  version: string
  expectedRevision?: PromptRevision
}

export function PromptVersionHistory(props: PromptVersionHistoryProps) {
  const { family, bookLabel, expectedRevision } = props
  return family && bookLabel && expectedRevision !== undefined
    ? <FamilyRestoreHistory {...props} family={family} bookLabel={bookLabel} expectedRevision={expectedRevision} />
    : <LegacyPromptVersionHistory {...props} />
}

function LegacyPromptVersionHistory({
  promptName,
  bookLabel,
  modelId,
  currentContent,
  editedContent,
  disabled,
  hasUnsavedChanges,
  expectedRevision,
  onActivateRefused,
  className,
  onCurrentVersionChanged,
}: PromptVersionHistoryProps) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const [selectedVersionName, setSelectedVersionName] = useState<string | null>(null)

  const versionsQuery = useQuery({
    queryKey: ["prompt-versions", promptName, modelId, bookLabel],
    queryFn: () => api.listPromptVersions(promptName, modelId, bookLabel),
    enabled: !disabled && promptName.length > 0,
  })

  const versions = versionsQuery.data?.versions ?? []
  const baselineContent = versionsQuery.data?.fallbackContent ?? currentContent
  const isUnsavedSelected = hasUnsavedChanges && selectedVersionName === UNSAVED_VERSION_KEY
  const selectedVersion = useMemo(
    () => versions.find((version) => version.version === selectedVersionName) ?? versions[0] ?? null,
    [selectedVersionName, versions],
  )
  const selectedContent = isUnsavedSelected
    ? editedContent
    : selectedVersion?.content ?? currentContent
  const diffRows = useMemo(
    () => buildPromptLineDiff(baselineContent, selectedContent),
    [baselineContent, selectedContent],
  )
  const hasDiff = diffRows.some((row) => row.kind !== "unchanged")

  useEffect(() => {
    if (hasUnsavedChanges) {
      setSelectedVersionName(UNSAVED_VERSION_KEY)
      return
    }
    setSelectedVersionName(versionsQuery.data?.currentVersion ?? versions[0]?.version ?? null)
  }, [hasUnsavedChanges, promptName, modelId, versionsQuery.data?.currentVersion, versions])

  const activateMutation = useMutation({
    mutationFn: ({ promptName, bookLabel, modelId, version, expectedRevision }: ActivatePromptVersionVariables) =>
      api.setPromptVersionCurrent(promptName, version, modelId, bookLabel, expectedRevision),
    onSuccess: async (prompt, variables) => {
      await onCurrentVersionChanged(variables.promptName, variables.modelId, prompt, variables.bookLabel)
      await queryClient.invalidateQueries({
        queryKey: ["prompt-versions", variables.promptName, variables.modelId, variables.bookLabel],
      })
      toast.success(t`Prompt version selected.`)
    },
    onError: (error) => {
      onActivateRefused?.(error)
      toast.error(
        error instanceof Error
          ? error.message
          : t`Unable to select prompt version.`,
      )
    },
  })

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-background", className)}>
      {versionsQuery.isLoading ? (
        <PromptVersionHistorySkeleton />
      ) : versions.length === 0 && !hasUnsavedChanges ? (
        <div className="flex min-h-0 flex-1 items-center justify-center px-4 text-sm text-muted-foreground">
          <Trans>No saved prompt versions yet.</Trans>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
              <GitCompare className="size-4 text-muted-foreground" />
              <span className="text-sm font-medium text-foreground">
                <Trans>Diff against fallback</Trans>
              </span>
              {isUnsavedSelected ? (
                <Badge variant="outline" className="h-5 rounded-full px-2 text-[11px]">
                  <Trans>Unsaved changes</Trans>
                </Badge>
              ) : selectedVersion?.isCurrent ? (
                <Badge variant="secondary" className="h-5 rounded-full px-2 text-[11px]">
                  <Trans>Current</Trans>
                </Badge>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="ml-auto h-7"
                disabled={
                  !selectedVersion
                  || isUnsavedSelected
                  || selectedVersion.isCurrent
                  || activateMutation.isPending
                  || hasUnsavedChanges
                }
                onClick={() => {
                  if (selectedVersion) {
                    activateMutation.mutate({
                      promptName,
                      bookLabel,
                      modelId,
                      version: selectedVersion.version,
                      expectedRevision,
                    })
                  }
                }}
              >
                <CheckCircle2 className="size-3.5" />
                <Trans>Use as current</Trans>
              </Button>
            </div>

            {!hasDiff ? (
              <div className="flex min-h-0 flex-1 items-center justify-center px-4 text-sm text-muted-foreground">
                <Trans>No differences from the fallback prompt.</Trans>
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto bg-background">
                <div className="min-w-max py-2 font-mono text-xs">
                  {diffRows.map((row, index) => (
                    <DiffLine key={`${row.kind}-${index}`} row={row} />
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="w-60 shrink-0 overflow-y-auto border-l p-2">
            <div className="flex flex-col gap-1">
              {hasUnsavedChanges ? (
                <UnsavedVersionListItem
                  selected={isUnsavedSelected}
                  onSelect={() => setSelectedVersionName(UNSAVED_VERSION_KEY)}
                />
              ) : null}
              {versions.map((version) => (
                <VersionListItem
                  key={version.version}
                  version={version}
                  selected={selectedVersion?.version === version.version}
                  onSelect={() => setSelectedVersionName(version.version)}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const sameContext = (a: PromptFamilyRequestContext, b: PromptFamilyRequestContext) =>
  a.book === b.book && a.family === b.family && a.requestedModelId === b.requestedModelId && a.effectiveModelId === b.effectiveModelId
/** A Restore target's logical identity: equal file names at different locations stay distinct. */
const targetKey = (target: PromptFamilyRestoreTarget) => JSON.stringify(target.kind === "version" ? [target.kind, target.versionId] : [target.kind, target.source])

/**
 * SPEC-0011 D: the Restore inventory of a managed book family. Only an
 * inventory of the editor's loaded context and revision is offered; each
 * entry is previewed by its own target, and only a readable preview of that
 * same context, revision and target can be restored. An unavailable preview
 * grants nothing. A version restores directly on that revision (a refusal is
 * reviewed in the editor); an outside file is restored only through the
 * editor's explicit review. Nothing here is deduplicated: every retained
 * version and outside file is listed, empty ones included.
 */
function FamilyRestoreHistory({
  promptName,
  bookLabel,
  modelId,
  family,
  expectedRevision,
  currentContent,
  editedContent,
  disabled,
  hasUnsavedChanges,
  onActivateRefused,
  onReviewRestore,
  onCurrentVersionChanged,
  onCurrentVersionChangedUnread,
  onReloadLatest,
  className,
}: PromptVersionHistoryProps & { family: PromptFamilyReadState; bookLabel: string; expectedRevision: PromptRevision }) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const inventoryQuery = useQuery({
    // Under the history key, so every prompt write's invalidation reloads it.
    queryKey: ["prompt-versions", promptName, modelId, bookLabel, "restore-inventory"],
    queryFn: () => api.getFamilyRestoreInventory(promptName, bookLabel, modelId),
    enabled: !disabled,
  })
  const inventory = inventoryQuery.data
  const bound = inventory != null && sameContext(inventory.context, family.context) && inventory.revision === expectedRevision
  const entries = bound ? inventory.entries : []
  const currentVersionId = family.selection?.kind === "version" ? family.selection.versionId : null
  const candidateIds = new Set((family.candidates ?? []).map((entry) => entry.versionId))
  const isUnsavedSelected = hasUnsavedChanges && selectedKey === UNSAVED_VERSION_KEY
  const selected = entries.find((entry) => targetKey(entry.target) === selectedKey)
    ?? entries.find((entry) => entry.kind === "version" && entry.target.versionId === currentVersionId)
    ?? entries[0] ?? null

  useEffect(() => {
    if (hasUnsavedChanges) setSelectedKey(UNSAVED_VERSION_KEY)
    else setSelectedKey((key) => key === UNSAVED_VERSION_KEY ? null : key)
  }, [hasUnsavedChanges])

  const previewQuery = useQuery({
    queryKey: ["prompt-versions", promptName, modelId, bookLabel, "restore-preview", inventory?.revision, selected ? targetKey(selected.target) : null],
    queryFn: () => api.getFamilyRestorePreview(promptName, bookLabel, modelId, selected!.target),
    enabled: bound && selected != null && !isUnsavedSelected,
  })
  const preview = previewQuery.data
  const readable = preview?.availability === "readable" && selected != null && inventory != null
    && sameContext(preview.context, inventory.context) && preview.revision === inventory.revision && targetKey(preview.target) === targetKey(selected.target)
    ? preview : null
  const selectedContent = isUnsavedSelected ? editedContent : readable?.content ?? currentContent
  const diffRows = useMemo(() => buildPromptLineDiff(currentContent, selectedContent), [currentContent, selectedContent])
  const hasDiff = diffRows.some((row) => row.kind !== "unchanged")
  const isCurrent = selected?.kind === "version" && selected.target.versionId === currentVersionId

  const restoreMutation = useMutation({
    mutationFn: async ({ target, revision }: { target: PromptFamilyRestoreTarget; revision: PromptRevision }) =>
      settledPromptWrite(await api.restoreFamilyPromptTarget(promptName, bookLabel, modelId, revision, target)).prompt,
    onSuccess: async (prompt) => {
      if (prompt) await onCurrentVersionChanged(promptName, modelId, prompt, bookLabel)
      else await onCurrentVersionChangedUnread?.(promptName, modelId, bookLabel)
      await queryClient.invalidateQueries({ queryKey: ["prompt-versions", promptName, modelId, bookLabel] })
      toast.success(t`Prompt version selected.`)
    },
    onError: (error, { target }) => {
      onActivateRefused?.(error, target)
      toast.error(error instanceof Error ? error.message : t`Unable to select prompt version.`)
    },
  })
  const restore = () => {
    if (!selected || !readable) return
    if (selected.target.kind === "legacy") onReviewRestore?.(selected.target, readable.revision, readable.content)
    else restoreMutation.mutate({ target: selected.target, revision: readable.revision })
  }

  return (
    <div className={cn("flex h-full min-h-0 flex-col bg-background", className)}>
      {inventoryQuery.isLoading ? (
        <PromptVersionHistorySkeleton />
      ) : inventoryQuery.isError ? (
        <div role="status" className="flex min-h-0 flex-1 items-center justify-center px-4 text-sm text-destructive">
          {inventoryQuery.error instanceof Error ? inventoryQuery.error.message : t`Unable to select prompt version.`}
        </div>
      ) : !bound && inventory != null ? (
        <div role="status" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-sm text-muted-foreground">
          <Trans>The saved versions changed since this prompt was loaded. Reload the prompt to restore a version.</Trans>
          {onReloadLatest && !hasUnsavedChanges ? (
            <Button type="button" variant="outline" size="sm" className="h-7" onClick={onReloadLatest}>
              <Trans>Refresh</Trans>
            </Button>
          ) : null}
        </div>
      ) : entries.length === 0 && !hasUnsavedChanges ? (
        <div className="flex min-h-0 flex-1 items-center justify-center px-4 text-sm text-muted-foreground">
          <Trans>No saved prompt versions yet.</Trans>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
              <GitCompare className="size-4 text-muted-foreground" />
              <span className="text-sm font-medium text-foreground">
                <Trans>Diff against the shown prompt</Trans>
              </span>
              {isUnsavedSelected ? (
                <Badge variant="outline" className="h-5 rounded-full px-2 text-[11px]"><Trans>Unsaved changes</Trans></Badge>
              ) : isCurrent ? (
                <Badge variant="secondary" className="h-5 rounded-full px-2 text-[11px]"><Trans>Current</Trans></Badge>
              ) : null}
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="ml-auto h-7"
                disabled={!selected || !readable || isUnsavedSelected || isCurrent || restoreMutation.isPending || hasUnsavedChanges}
                onClick={restore}
              >
                <CheckCircle2 className="size-3.5" />
                <Trans>Use as current</Trans>
              </Button>
            </div>

            {!isUnsavedSelected && (preview?.availability === "unavailable" || previewQuery.isError) ? (
              <div role="status" className="flex min-h-0 flex-1 items-center justify-center px-4 text-sm text-destructive">
                <Trans>This version cannot be read right now, so it cannot be restored.</Trans>
              </div>
            ) : !isUnsavedSelected && readable?.content === "" ? (
              <div className="flex min-h-0 flex-1 items-center justify-center px-4 text-sm text-muted-foreground">
                <Trans>This version is empty.</Trans>
              </div>
            ) : !hasDiff ? (
              <div className="flex min-h-0 flex-1 items-center justify-center px-4 text-sm text-muted-foreground">
                <Trans>No differences from the shown prompt.</Trans>
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto bg-background">
                <div className="min-w-max py-2 font-mono text-xs">
                  {diffRows.map((row, index) => <DiffLine key={`${row.kind}-${index}`} row={row} />)}
                </div>
              </div>
            )}
          </div>

          <div className="w-60 shrink-0 overflow-y-auto border-l p-2">
            <div className="flex flex-col gap-1">
              {hasUnsavedChanges ? (
                <UnsavedVersionListItem selected={isUnsavedSelected} onSelect={() => setSelectedKey(UNSAVED_VERSION_KEY)} />
              ) : null}
              {entries.map((entry) => (
                <RestoreEntryListItem
                  key={targetKey(entry.target)}
                  entry={entry}
                  current={entry.kind === "version" && entry.target.versionId === currentVersionId}
                  candidate={entry.kind === "version" && candidateIds.has(entry.target.versionId)}
                  selected={!isUnsavedSelected && selected != null && targetKey(selected.target) === targetKey(entry.target)}
                  onSelect={() => setSelectedKey(targetKey(entry.target))}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function RestoreEntryListItem({ entry, current, candidate, selected, onSelect }: {
  entry: PromptFamilyRestoreEntry
  current: boolean
  candidate: boolean
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      className={cn(
        "flex w-full min-w-0 flex-col gap-1 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
        selected ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/70 hover:text-accent-foreground",
      )}
      onClick={onSelect}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <span className="truncate font-medium text-foreground">
          {entry.kind === "version" ? formatVersionDate(entry.createdAt) : <Trans>Outside the editor</Trans>}
        </span>
        {current ? (
          <Badge variant="secondary" className="ml-auto h-5 shrink-0 rounded-full px-2 text-[11px]"><Trans>Current</Trans></Badge>
        ) : candidate ? (
          <Badge variant="outline" className="ml-auto h-5 shrink-0 rounded-full px-2 text-[11px]"><Trans>Candidate</Trans></Badge>
        ) : null}
      </span>
      {entry.kind === "version" ? (
        <>
          {entry.legacySource ? (
            <span className="block max-w-full truncate text-[11px]">
              <Trans>Copied from</Trans> <PromptLegacySourceLabel source={entry.legacySource} />
            </span>
          ) : null}
          <span className="block max-w-full truncate font-mono text-[11px]">{entry.target.versionId}</span>
        </>
      ) : (
        <span className="block max-w-full truncate text-[11px]">
          <PromptLegacySourceLabel source={entry.target.source} />
          {entry.byteLength === 0 ? <> · <Trans>empty</Trans></> : null}
        </span>
      )}
    </button>
  )
}

function VersionListItem({
  version,
  selected,
  onSelect,
}: {
  version: PromptVersionSummary
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      className={cn(
        "flex w-full min-w-0 flex-col gap-1 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
        selected ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/70 hover:text-accent-foreground",
      )}
      onClick={onSelect}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <span className="truncate font-medium text-foreground">
          {formatVersionDate(version.createdAt)}
        </span>
        {version.isCurrent ? (
          <Badge variant="secondary" className="ml-auto h-5 shrink-0 rounded-full px-2 text-[11px]">
            <Trans>Current</Trans>
          </Badge>
        ) : null}
      </span>
      <span className="block max-w-full truncate font-mono text-[11px]">
        {version.version}
      </span>
    </button>
  )
}

function UnsavedVersionListItem({
  selected,
  onSelect,
}: {
  selected: boolean
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      className={cn(
        "flex w-full min-w-0 flex-col gap-1 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
        selected ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/70 hover:text-accent-foreground",
      )}
      onClick={onSelect}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <span className="truncate font-medium text-foreground">
          <Trans>Unsaved changes</Trans>
        </span>
        <Badge variant="outline" className="ml-auto h-5 shrink-0 rounded-full px-2 text-[11px]">
          <Trans>Draft</Trans>
        </Badge>
      </span>
      <span className="block max-w-full truncate text-[11px]">
        <Trans>Compared with fallback prompt.</Trans>
      </span>
    </button>
  )
}

function DiffLine({ row }: { row: PromptDiffRow }) {
  const marker = row.kind === "added" ? "+" : row.kind === "removed" ? "-" : " "
  const lineNumber = row.kind === "removed" ? row.oldLineNumber : row.newLineNumber

  return (
    <div
      className={cn(
        "grid grid-cols-[4rem_1.5rem_minmax(40rem,1fr)] px-3 leading-5",
        row.kind === "added" && "bg-emerald-50 text-emerald-950",
        row.kind === "removed" && "bg-rose-50 text-rose-950",
      )}
    >
      <span className="select-none pr-3 text-right text-muted-foreground">
        {lineNumber ?? ""}
      </span>
      <span className="select-none text-center text-muted-foreground">{marker}</span>
      <pre className="m-0 min-w-0 whitespace-pre-wrap break-words font-mono">
        {row.value || " "}
      </pre>
    </div>
  )
}

function PromptVersionHistorySkeleton() {
  return (
    <div className="flex min-h-0 flex-1" aria-hidden="true">
      <div className="min-w-0 flex-1 p-3">
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((item) => (
            <div key={item} className="h-3 animate-pulse rounded-sm bg-muted-foreground/10" />
          ))}
        </div>
      </div>
      <div className="w-60 shrink-0 border-l p-2">
        <div className="flex flex-col gap-1">
          {[0, 1, 2].map((item) => (
            <div key={item} className="rounded-md px-2 py-2">
              <div className="h-3 w-40 animate-pulse rounded-sm bg-muted-foreground/15" />
              <div className="mt-2 h-2.5 w-52 animate-pulse rounded-sm bg-muted-foreground/10" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function formatVersionDate(createdAt: string | null): string {
  if (!createdAt) return ""
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) return createdAt
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "medium",
  }).format(date)
}
