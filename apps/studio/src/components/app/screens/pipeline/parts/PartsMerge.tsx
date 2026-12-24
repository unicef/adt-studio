import { useEffect, useId, useRef, useState } from "react"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { CircleCheck, Combine, FileArchive, Loader2, Sparkles, TriangleAlert, Upload, X } from "lucide-react"
import type { MergePreview, MergeResult, SplitStatus } from "@/api/client"
import { fmtRange } from "@/components/parts/parts-utils"
import type { MergePartFlow } from "@/components/parts/useMergePartFlow"
import { UnavailableHint } from "@/components/pipeline/components/UnavailableHint"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { Button } from "@/components/ui/button"
import { useApiKey, useBookStructuredTextAvailability } from "@/hooks/use-api-key"
import { useRegenerateBookSummary } from "@/hooks/use-books"
import { cn } from "@/lib/utils"
import { ColumnHeading, ErrorNote, Note, PRIMARY_BUTTON } from "./partsLook"
import { differingSettings, includedStages, stagesToRerun } from "./partsText"

const SUCCESS_TEXT = "flex items-center gap-2 text-[13px] font-semibold text-emerald-800 dark:text-emerald-300"
const SMALL_BUTTON = "h-[34px] self-start rounded-lg px-3 text-[13px] font-semibold"

/** "Merge a completed part": choose the returned file, see what it holds, merge it. */
export function PartsMerge({ label, status, flow }: { label: string; status: SplitStatus | undefined; flow: MergePartFlow }) {
  const { t } = useLingui()
  const headingId = useId()
  const fileRef = useRef<HTMLInputElement>(null)
  const areaRef = useRef<HTMLDivElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const browse = () => fileRef.current?.click()

  // Each stage replaces the controls of the last one, so the focus follows to what the new one starts with.
  const lastStage = useRef(flow.stage)
  useEffect(() => {
    if (lastStage.current === flow.stage) return
    lastStage.current = flow.stage
    areaRef.current?.querySelector<HTMLElement>("[data-stage-focus]")?.focus()
  }, [flow.stage])

  const drop = {
    onDragOver: (event: React.DragEvent) => {
      event.preventDefault()
      setDragOver(true)
    },
    onDragLeave: () => setDragOver(false),
    onDrop: (event: React.DragEvent) => {
      event.preventDefault()
      setDragOver(false)
      if (!flow.isMerging) flow.select(event.dataTransfer.files?.[0] ?? null)
    },
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3.5">
      <ColumnHeading id={headingId} icon={Combine} title={<Trans>Merge a completed part</Trans>}>
        <Trans>
          Upload a completed part (exported as a project). Per-page results are
          copied in as new versions; book-level stages are marked for re-running.
        </Trans>
      </ColumnHeading>
      <input
        ref={fileRef}
        type="file"
        accept=".zip"
        className="hidden"
        aria-label={t`Merge a completed part`}
        onChange={(event) => {
          flow.select(event.target.files?.[0] ?? null)
          // The same file can be chosen again.
          event.target.value = ""
        }}
      />

      <div ref={areaRef} className="flex flex-col gap-2.5">
        {flow.stage === "complete" && (
          <Note tone="success" className="flex flex-col gap-1.5">
            <span className={SUCCESS_TEXT}>
              <CircleCheck aria-hidden className="size-4 shrink-0" />
              <Trans>All {status?.pageCount ?? 0} pages merged in</Trans>
            </span>
            <p>
              <Trans>
                Every page has been merged back from its part — the whole book is
                in place.
              </Trans>
            </p>
            <Button type="button" variant="outline" data-stage-focus="" onClick={flow.startAnother} className={cn(SMALL_BUTTON, "mt-1")}>
              <Upload aria-hidden />
              <Trans>Merge another part</Trans>
            </Button>
          </Note>
        )}

        {flow.stage === "result" && flow.result && <MergeDone label={label} result={flow.result} status={status} onAnother={flow.reset} />}

        {flow.stage === "pick" && (
          <button
            type="button"
            data-stage-focus=""
            onClick={browse}
            {...drop}
            className={cn(
              "flex h-[168px] w-full cursor-pointer flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
              dragOver ? "border-brand-700 bg-brand-50 text-brand-800" : "border-muted-foreground/60 text-muted-foreground hover:border-brand-500 hover:bg-muted/30",
            )}
          >
            <Upload aria-hidden className="pointer-events-none size-6" />
            <span className="pointer-events-none">
              <Trans>
                Drop a part <span className="font-medium text-foreground">.zip</span> here, or
                browse
              </Trans>
            </span>
          </button>
        )}

        {flow.stage === "file" && flow.file && (
          <div {...drop} className={cn("flex h-12 items-center gap-2.5 rounded-xl border pr-2 pl-3.5", dragOver ? "border-brand-700 bg-brand-50" : "bg-muted/30")}>
            <FileArchive aria-hidden className="size-[18px] shrink-0 text-brand-700" />
            <span title={flow.file.name} className="min-w-0 flex-1 truncate text-[13px] font-medium">
              {flow.file.name}
            </span>
            <Button type="button" variant="ghost" size="xs" data-stage-focus="" disabled={flow.isMerging} onClick={browse} className="font-semibold text-muted-foreground">
              <Trans>Change</Trans>
            </Button>
            <Button type="button" variant="ghost" size="icon-xs" disabled={flow.isMerging} onClick={flow.reset} aria-label={t`Remove file`}>
              <X aria-hidden />
            </Button>
          </div>
        )}

        <div role="status" className="flex flex-col gap-2.5 empty:hidden">
          {flow.isAnalyzing && (
            <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
              <Trans>Analyzing part…</Trans>
            </p>
          )}
          {flow.stage === "file" && flow.preview && <PartContents preview={flow.preview} />}
        </div>
        <div role="alert" className="flex flex-col gap-2.5 empty:hidden">
          {flow.selectError && <ErrorNote title={flow.selectError} />}
          {flow.previewError && <ErrorNote title={flow.previewError.title} hint={flow.previewError.hint} />}
          {flow.mergeError && <ErrorNote title={flow.mergeError.title} hint={flow.mergeError.hint} />}
        </div>

        {flow.stage === "file" && flow.preview && (
          <>
            {flow.needsAcknowledge && (
              <label className="flex cursor-pointer items-start gap-2.5 text-[12.5px] leading-[18px]">
                <input
                  type="checkbox"
                  checked={flow.acknowledge}
                  disabled={flow.isMerging}
                  onChange={(event) => flow.setAcknowledge(event.target.checked)}
                  className="mt-0.5 size-4 shrink-0 accent-brand-700"
                />
                <span>
                  <Trans>
                    I understand the part was processed with different
                    prompts/models and want to merge it anyway.
                  </Trans>
                </span>
              </label>
            )}
            {/* aria-disabled while it works, so the focus is still here when the result takes it over. */}
            <Button
              type="button"
              disabled={!flow.canMerge}
              aria-disabled={flow.isMerging || undefined}
              title={flow.preview.blocked ? t`This part cannot be merged` : undefined}
              onClick={() => {
                if (!flow.isMerging) flow.merge()
              }}
              className={cn(SMALL_BUTTON, PRIMARY_BUTTON, "aria-disabled:cursor-default aria-disabled:opacity-50")}
            >
              <Combine aria-hidden />
              {flow.isMerging ? <Trans>Merging…</Trans> : <Trans>Merge part</Trans>}
            </Button>
          </>
        )}
      </div>
    </section>
  )
}

/** What the file holds, before anything is merged. The server's English reasons are said again here, translated. */
function PartContents({ preview }: { preview: MergePreview }) {
  const stages = includedStages(preview)
  const differs = differingSettings(preview.semanticsDiff)
  return (
    <Note tone="plain" className="flex flex-col gap-1.5">
      <p className="flex flex-wrap gap-x-3.5 font-medium tabular-nums">
        <span>
          <Trans>
            Pages {preview.range.startPage}–{preview.range.endPage}
          </Trans>
        </span>
        {(preview.addedPageNumbers.length > 0 || preview.replacedPageNumbers.length === 0) && (
          <span className="text-emerald-800 dark:text-emerald-300">
            <Plural value={preview.addedPageNumbers.length} one="# page added" other="# pages added" />
          </span>
        )}
        {preview.replacedPageNumbers.length > 0 && (
          <span className="text-amber-800 dark:text-amber-300">
            <Plural value={preview.replacedPageNumbers.length} one="# page replaced" other="# pages replaced" />
          </span>
        )}
      </p>
      {preview.blocked ? (
        <p className="flex items-start gap-2 text-red-800 dark:text-red-200">
          <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <Trans>This part was extracted from a different PDF, spread mode, or schema version than the target book. Page ids do not line up, so it cannot be merged.</Trans>
        </p>
      ) : (
        !preview.semanticsMatch && (
          <p className="flex items-start gap-2 text-amber-800 dark:text-amber-200">
            <TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>
              <Trans>This part was processed with different prompts, models, or editing language than the target book. Pages still align, but their generated structure may differ.</Trans>
              {(differs.slugs.length > 0 || differs.language) && (
                <>
                  {" "}
                  <Trans>Different settings in:</Trans>{" "}
                  {differs.slugs.map(getStageLabelI18n).join(", ")}
                  {differs.language && (
                    <>
                      {differs.slugs.length > 0 && ", "}
                      <Trans>Editing language</Trans>
                    </>
                  )}
                </>
              )}
            </span>
          </p>
        )
      )}
      {!preview.blocked && stages.length > 0 && (
        <p className="text-muted-foreground tabular-nums">
          <Trans>Includes:</Trans> {stages.map((stage) => `${getStageLabelI18n(stage.slug)} (${stage.pages})`).join(", ")}
        </p>
      )}
    </Note>
  )
}

function MergeDone({ label, result, status, onAnother }: { label: string; result: MergeResult; status: SplitStatus | undefined; onAnother: () => void }) {
  return (
    <>
      <Note tone="success" className="flex flex-col gap-1.5">
        <p tabIndex={-1} data-stage-focus="" className={cn(SUCCESS_TEXT, "outline-none")}>
          <CircleCheck aria-hidden className="size-4 shrink-0" />
          <span>
            <Trans>Merged</Trans> · <Plural value={result.addedPages} one="# page added" other="# pages added" />,{" "}
            <Plural value={result.replacedPages} one="# page replaced" other="# pages replaced" />
          </span>
        </p>
        <p>
          <Trans>Re-run these stages on the assembled book:</Trans>{" "}
          <strong className="font-semibold">{stagesToRerun(result.staleSteps).map(getStageLabelI18n).join(", ")}</strong>
        </p>
        {result.metadataMerged && (
          <p className="text-muted-foreground">
            <Trans>
              Book metadata (title, authors, publisher) was taken from this
              part and now appears in the Extract step, where you can edit it.
            </Trans>
          </p>
        )}
      </Note>
      {result.bookSummaryStale && <SummaryNote label={label} />}
      <MergedPages status={status} />
      <Button type="button" variant="outline" onClick={onAnother} className={SMALL_BUTTON}>
        <Trans>Merge another</Trans>
      </Button>
    </>
  )
}

function MergedPages({ status }: { status: SplitStatus | undefined }) {
  if (!status || status.pageCount === 0) return null
  if (status.fullyMerged) {
    return (
      <p className={SUCCESS_TEXT}>
        <CircleCheck aria-hidden className="size-3.5 shrink-0" />
        <Trans>All {status.pageCount} pages merged in</Trans>
      </p>
    )
  }
  return (
    <p className="flex flex-wrap gap-x-4 text-[12.5px] leading-[18px] text-muted-foreground tabular-nums">
      {status.mergedRanges.length > 0 && (
        <span>
          <Trans>Imported:</Trans> <strong className="font-semibold text-foreground">{status.mergedRanges.map(fmtRange).join(", ")}</strong>
        </span>
      )}
      <span>
        <Trans>Missing:</Trans> <strong className="font-semibold text-foreground">{status.missingRanges.map(fmtRange).join(", ")}</strong>
      </span>
    </p>
  )
}

function SummaryNote({ label }: { label: string }) {
  const { t } = useLingui()
  const regenerate = useRegenerateBookSummary()
  const { apiKey } = useApiKey()
  const hasProvider = useBookStructuredTextAvailability(label)
  const button = (
    <Button
      type="button"
      variant="outline"
      aria-disabled={!hasProvider || regenerate.isPending || undefined}
      onClick={() => {
        if (hasProvider && !regenerate.isPending) regenerate.mutate({ label, apiKey })
      }}
      className={cn(SMALL_BUTTON, "aria-disabled:cursor-default aria-disabled:opacity-55")}
    >
      {regenerate.isPending ? <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" /> : <Sparkles aria-hidden />}
      <Trans>Regenerate book summary</Trans>
    </Button>
  )
  return (
    <Note tone="warning" className="flex flex-col gap-2 text-amber-900 dark:text-amber-200">
      <p>
        <Trans>
          The book summary covers the whole book — regenerate it on the
          assembled book once you've merged your last part.
        </Trans>
      </p>
      <div role="status" className="flex flex-col gap-2 text-foreground">
        {regenerate.isSuccess ? (
          <span className={cn(SUCCESS_TEXT, "text-[12.5px]")}>
            <CircleCheck aria-hidden className="size-3.5 shrink-0" />
            <Trans>Book summary regeneration queued</Trans>
          </span>
        ) : hasProvider ? (
          button
        ) : (
          <UnavailableHint hint={t`Set your API key first`}>{button}</UnavailableHint>
        )}
        {regenerate.isError && <ErrorNote title={<Trans>The book summary couldn't be regenerated. Try again.</Trans>} />}
      </div>
    </Note>
  )
}
