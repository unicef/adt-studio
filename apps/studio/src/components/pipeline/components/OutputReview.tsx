import { OutputReviewPanel } from "./output-review/OutputReviewPanel"
import { buildReviewPlan, hasOutputConflict, identityKey, outputLocationCount, reviewGuard, reviewRunOptions } from "./output-review/review-plan"
import { useEffect, useState, type ReactNode } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { AlertTriangle, TextCursorInput, Volume2 } from "lucide-react"
import { OUTPUT_KIND_TO_STAGE, type OutputKind, type OutputStatus, type StageName, type OutputDisclosureOptions } from "@adt/types"
import { api } from "@/api/client"
import { useApiKey } from "@/hooks/use-api-key"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { useFloatingSaveDirtyEntries } from "./floating-save"
import { useBookRun } from "@/hooks/use-book-run"
import { refreshRunStatus } from "@/hooks/run-query-invalidation"
import { getStageLabelI18n } from "../pipeline-i18n"

import { useOutputs } from "@/hooks/use-outputs"
import { isConfirmedRead, useSpeechMissingSuppressed, useStageAttentionCollapsed } from "@/hooks/use-stage-attention-collapse"
import { needsAttention } from "./output-review/review-plan"
export { useOutputs } from "@/hooks/use-outputs"

/** Job completion and saved content are separate. An invalidated job must not
 * hide a preserved editor behind the first-run setup screen. */
export function useHasSavedOutputs(bookLabel: string, stage: StageName) {
  const { data } = useOutputs(bookLabel)
  return data?.outputs.some((output) => OUTPUT_KIND_TO_STAGE[output.identity.kind] === stage &&
    output.identity.kind !== "preparation" && (output.usable || output.protected)) ?? false
}

/** A stage's outputs that review looks at (what CatalogSummary and the new screens' band list). */
export function stageOutputs(data: { outputs: OutputStatus[]; missingStages?: StageName[] } | undefined, stage: StageName) {
  return (data?.outputs ?? []).filter((output) => !output.excluded && OUTPUT_KIND_TO_STAGE[output.identity.kind] === stage &&
    (stage !== "translate" || output.identity.kind !== "preparation") && (missingShown(data, output) || !output.missing))
}

/** Missing output is attention only after its stage's first attempt. */
function missingShown(data: { outputs: OutputStatus[]; missingStages?: StageName[] } | undefined, output: OutputStatus) {
  return !!data?.missingStages?.includes(OUTPUT_KIND_TO_STAGE[output.identity.kind])
}

export function OutputReview({ bookLabel, id, kinds, language, voiceSlot, dirty = false, compact = false, edited = false, description, showMissing = true, outOfSyncLabel }: {
  bookLabel: string; id: string; kinds: OutputKind[]; language?: string; voiceSlot?: string; dirty?: boolean; compact?: boolean; edited?: boolean; description?: string; showMissing?: boolean
  /** The compact mark's words when several outputs share a row ("Timing out of sync"). */
  outOfSyncLabel?: string
}) {
  const { data } = useOutputs(bookLabel)
  const outputs = data?.outputs.filter((output) => ((showMissing && missingShown(data, output)) || !output.missing) && output.identity.id === id && kinds.includes(output.identity.kind) &&
    (!language || !output.identity.language || output.identity.language === language) && (!voiceSlot || !output.identity.voiceSlot || output.identity.voiceSlot === voiceSlot)) ?? []
  return <div className={compact ? "flex flex-wrap items-center gap-1" : "space-y-1"}>{outputs.map((output) => <OutputReviewItem key={JSON.stringify(output.identity)} bookLabel={bookLabel} output={output} outputs={data?.outputs ?? []} dirty={dirty} compact={compact} edited={edited} description={description} outOfSyncLabel={outOfSyncLabel} />)}</div>
}

function OutputReviewItem({ bookLabel, output, outputs, reviewTargets, dirty = false, disclosure = false, detail = false, compact = false, inline = false, edited = false, description, outOfSyncLabel, replaceLabel }: {
  bookLabel: string; output: OutputStatus; outputs: OutputStatus[]; reviewTargets?: OutputStatus[]; dirty?: boolean; disclosure?: boolean; detail?: boolean; compact?: boolean; inline?: boolean; edited?: boolean; description?: string; outOfSyncLabel?: string; replaceLabel?: string
}) {
  const { t } = useLingui()
  const { apiKey } = useApiKey()
  const queryClient = useQueryClient()
  const dirtyEntries = useFloatingSaveDirtyEntries()
  const hasDraft = dirty || edited || dirtyEntries.length > 0
  const [replace, setReplace] = useState(false)
  const [showSource, setShowSource] = useState(false)
  const { isRunning } = useBookRun()
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["books", bookLabel] })
  const mutation = useMutation({
    mutationFn: async (action: "keep" | "checked" | "generate" | "replace" | "retry" | "skip") => {
      if (action === "skip") return api.skipOutputs(bookLabel, { identities: [output.identity] })
      if (hasDraft || isRunning) return
      if (action === "checked") return api.reviewOutput(bookLabel, { ...reviewGuard(output), action })
      if (action === "keep") {
        for (const item of plan.keep) await api.reviewOutput(bookLabel, { ...reviewGuard(item), action: item.protected ? "keep" : "checked" })
        return
      }
      const targets = action === "replace" ? plan.replacement : plan.update
      if (targets.length) return api.runStages(bookLabel, apiKey, reviewRunOptions(targets, action === "replace"))
    },
    onSuccess: () => setReplace(false),
    onSettled: (_data, error, action) => error || ["keep", "checked", "skip"].includes(action) ? refresh() : refreshRunStatus(queryClient, bookLabel),
  })
  const disabled = mutation.isPending || isRunning
  if (output.excluded) return null
  const warnings = output.warnings
  if (!warnings.length && !output.updateNeeded && !output.missing && !output.manual && !edited) return null
  const targets = reviewTargets ?? [output]
  const plan = buildReviewPlan(targets, outputs, true)
  const sources = plan.sourceStages.map(getStageLabelI18n).join(", ")
  const count = plan.replace.length
  const fallback = output.identity.kind === "preparation" && warnings.some((warning) => !warning.source && warning.reason.startsWith("preparation-"))
  const upstream = outputs.filter((item) => warnings.some(({ source }) => source && item.identity.kind === source.kind && item.identity.id === source.id && item.identity.language === source.language && item.identity.voiceSlot === source.voiceSlot))
  const label = output.identity.kind === "translation" ? t`Translation` : output.identity.kind === "preparation" ? t`Speech text` : output.identity.kind === "audio" ? t`Audio` : output.identity.kind === "caption" ? t`Caption` : output.identity.kind === "easy-read" ? t`Easy Read` : output.identity.kind === "timestamps" ? t`Timestamps` : t`Image translation`
  const reasons = [...new Set(warnings.map((warning) => warning.reason === "legacy" ? t`Freshness is unknown. Existing content has been kept.`
    : warning.reason === "output-conflict" ? t`Multiple retained outputs share this ID. Save one reviewed value or explicitly replace it. Earlier versions remain in history.`
    : warning.reason === "source-conflict" ? t`Conflicting source text uses this ID. Resolve the source conflict before accepting dependent output.`
    : warning.reason === "source-changed" ? t`Source changed. Your edit has been kept.`
    : warning.reason === "preparation-failed" ? t`Text preparation failed. Speech text uses the original text.`
    : warning.reason === "preparation-outdated" ? t`Text preparation is outdated. Speech text uses the original text.`
    : warning.reason === "preparation-missing" ? t`Text preparation is missing. Speech text uses the original text.`
    : t`An input needs review.`))]
  const content = <div className={compact || inline ? "space-y-2 text-xs" : "rounded border border-amber-200/70 bg-amber-50/40 px-2 py-1 text-xs"}>
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium">{label}</span>
      {(output.manual || edited) && <span>{edited ? t`Unsaved edit` : t`Edited manually`}</span>}
      {output.updateNeeded && <span className="font-medium">{t`Out of sync`}</span>}
      {warnings.length > 0 && <span className="inline-flex items-center gap-1 font-medium"><AlertTriangle className="h-3 w-3" />{t`Warning`}</span>}
      {output.missing && <span className="font-medium">{t`Missing`}</span>}
    </div>
    {detail && output.sourceText && <p className="mt-1 text-muted-foreground">{output.sourceText}</p>}
    {detail && output.text && output.text !== output.sourceText && <p className="mt-1">{output.text}</p>}
    {reasons.map((reason) => <p key={reason} className="mt-1">{reason}</p>)}
    {description && <p className="mt-1 text-muted-foreground">{description}</p>}
    {disclosure && <p>{output.included ? t`Existing output is included.` : t`Missing output is omitted.`}</p>}
    {hasDraft && <p className="text-muted-foreground">{t`Save or cancel your draft before reviewing outputs.`}</p>}
    {!disclosure && sources && <p className="text-muted-foreground">{t`Includes linked source items in: ${sources}.`}</p>}
    {!compact && !inline && !hasDraft && !disclosure && ["easy-read", "preparation", "audio", "caption"].includes(output.identity.kind) && <p className="mt-1 text-muted-foreground">{t`Generation uses required section or page context and publishes only selected outputs. Current and protected outputs are kept.`}</p>}
    {!hasDraft && !disclosure && <div className="mt-1 flex flex-wrap gap-1">
      {isRunning && <Button size="sm" variant="ghost" disabled={mutation.isPending} onClick={() => mutation.mutate("skip")}>{t`Skip this run`}</Button>}
      {plan.keep.length > 0 && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mutation.mutate("keep")}>{output.manual ? t`Keep my edit` : t`Keep existing content`}</Button>}
      {fallback && output.usable && !hasOutputConflict(output) && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mutation.mutate("checked")}>{t`Mark checked`}</Button>}
      {fallback && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => count > 0 ? setReplace(true) : mutation.mutate("retry")}>{t`Retry preparation`}</Button>}
      {!fallback && !output.protected && plan.update.length > 0 && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => mutation.mutate("generate")}>{t`Generate selected output`}</Button>}
      {count > 0 && <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setReplace(!replace)}>{t`Regenerate`}</Button>}
      {replace && <div className="space-y-2">
        {count > 0 && <><p>{t`Regenerate and replace ${count} protected items? This replaces the edits listed below and updates their affected outputs.`}</p>
          <ul className="max-h-32 list-disc overflow-auto pl-4">{plan.replace.map(item => <li key={identityKey(item.identity)}>{item.text || item.sourceText || item.identity.id} {item.identity.language}</li>)}</ul></>}
        <Button size="sm" variant="outline" disabled={disabled} onClick={() => mutation.mutate("replace")}>{replaceLabel ?? t`Regenerate and replace my edit`}</Button>
      </div>}
      {upstream.length > 0 && <Button size="sm" variant="ghost" onClick={() => setShowSource(!showSource)}>{t`Review source`}</Button>}
    </div>}
    {output.identity.kind === "easy-read" && outputLocationCount(output) > 1 && <p className="mt-1 text-muted-foreground">{t`This text is shared by ${outputLocationCount(output)} sections. Updating it changes the shared text in every referring section.`}</p>}
    {showSource && upstream.map((source) => <div key={JSON.stringify(source.identity)} className="mt-2 border-l pl-2"><p className="mb-1 font-mono">{source.identity.id} {source.identity.language}</p><OutputReviewItem bookLabel={bookLabel} output={source} outputs={outputs} reviewTargets={targets} dirty={dirty} disclosure={disclosure} detail inline={inline} /></div>)}
    {mutation.error && <p className="mt-1 text-red-700">{mutation.error.message}</p>}
  </div>
  if (!compact) return content

  const optionalAudio = output.identity.kind === "audio" && output.missing
  const outOfSync = output.updateNeeded || warnings.some((warning) => warning.reason === "source-changed" || warning.reason === "preparation-outdated")
  const indicator = edited ? t`Unsaved edit` : output.manual ? t`Edited manually` : optionalAudio ? t`No audio` : outOfSync ? (outOfSyncLabel ?? t`Out of sync`) : output.missing ? t`Missing` : t`Needs review`
  const needsAttention = !edited && !optionalAudio && (outOfSync || warnings.length > 0)
  const manualEdit = edited || output.manual
  return <Popover onOpenChange={() => { setReplace(false); setShowSource(false) }}>
    <PopoverTrigger asChild>
      <button type="button" title={`${label}: ${indicator}`} aria-label={`${label}: ${indicator}`}
        className={cn("inline-flex min-h-5 items-center gap-1 whitespace-nowrap rounded px-1 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", needsAttention && "text-amber-700",
          manualEdit && "rounded-full bg-amber-50 px-1.5 font-medium text-amber-800 ring-1 ring-inset ring-amber-200 hover:bg-amber-100 hover:text-amber-900")}>
        {manualEdit ? <TextCursorInput className="h-3 w-3" /> : optionalAudio ? <Volume2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
        {manualEdit ? t`Manual edit` : indicator}
        {manualEdit && needsAttention && <AlertTriangle className="h-3 w-3" />}
      </button>
    </PopoverTrigger>
    <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)] p-3">{content}</PopoverContent>
  </Popover>
}

/** An output's details and actions behind the caller's own words. `replaceLabel`: the step's word for writing over an
 * edit ("Translate again"). */
export function OutputReviewDetails({ bookLabel, output, replaceLabel, children }: { bookLabel: string; output: OutputStatus; replaceLabel?: string; children: ReactNode }) {
  const { data } = useOutputs(bookLabel)
  return <Popover>
    <PopoverTrigger asChild>{children}</PopoverTrigger>
    <PopoverContent align="start" className="w-80 max-w-[calc(100vw-2rem)] p-3"><OutputReviewItem bookLabel={bookLabel} output={output} outputs={data?.outputs ?? []} inline replaceLabel={replaceLabel} /></PopoverContent>
  </Popover>
}

/** `collapsible` is the stage page's explicit opt-in to the remembered
 * collapsed box. Every other mount (the sidebar warning dialog, Export) omits
 * it and so always shows the full box, whatever is remembered.
 * `speechRunActive` is that page's run state: Speech queued or running. */
export function CatalogSummary({ bookLabel, stage, disclosure = false, features, expanded = false, collapsible = false, speechRunActive = false }: { bookLabel: string; stage?: StageName; disclosure?: boolean; features?: OutputDisclosureOptions; expanded?: boolean; collapsible?: boolean; speechRunActive?: boolean }) {
  const { t } = useLingui()
  const query = useOutputs(bookLabel, disclosure, features)
  const { data, error } = query
  const [collapsed, setCollapsed] = useStageAttentionCollapsed(bookLabel, stage)
  // Optional speech preparation is reviewed beside saved speech text, not as
  // unfinished translation work merely because a display string was edited.
  const outputs = (data?.outputs ?? []).filter((output) => !output.excluded && (!stage || OUTPUT_KIND_TO_STAGE[output.identity.kind] === stage) &&
    (disclosure || stage !== "translate" || output.identity.kind !== "preparation") &&
    (disclosure || missingShown(data, output) || !output.missing))
  const conflicts = stage ? data?.conflicts?.filter((conflict) => outputs.some((output) => output.identity.id === conflict.id)) : data?.conflicts
  // Forget the collapsed choice once this stage has nothing left, so its next
  // warnings appear in full. Only a settled successful read counts: loading,
  // a failed refresh and a refetch in flight all look empty or stale.
  // Missing Speech output hidden while a Speech run is queued or running is a
  // temporary zero, so it keeps the choice (see useSpeechMissingSuppressed).
  const attempted: { outputs: OutputStatus[]; missingStages?: StageName[] } | undefined = data
  const missingStages = attempted?.missingStages
  const hasMissing = !!stage && !!data?.outputs.some((output) =>
    !output.excluded && output.missing && OUTPUT_KIND_TO_STAGE[output.identity.kind] === stage && output.identity.kind !== "preparation")
  const empty = collapsible && isConfirmedRead(query) && !!data && !outputs.some(needsAttention) && !conflicts?.length
  const speechMissingSuppressed = useSpeechMissingSuppressed(speechRunActive, query.dataUpdatedAt)
  useEffect(() => {
    if (empty && !(stage && speechMissingSuppressed(stage, missingStages, hasMissing))) setCollapsed(false)
  }, [empty, stage, missingStages, hasMissing, speechMissingSuppressed, setCollapsed])
  if (error) return <p className="text-xs text-red-700">{error.message}</p>
  const ownershipPages = [...new Set(data?.ownershipWarnings?.map((warning) => warning.pageId) ?? [])].join(", ")
  return <>{ownershipPages && <div className="space-y-2 rounded border border-amber-300 p-2 text-xs text-amber-800"><p>{t`Some rendered sections on ${ownershipPages} have no verified section owner and are omitted from preview and export. Their content and history are retained. Review their section identities in Storyboard.`}</p></div>}<OutputReviewPanel defaultOpen={expanded} bookLabel={bookLabel} outputs={outputs} catalog={data?.outputs ?? []} conflicts={conflicts} disclosure={disclosure}
    collapsed={collapsed} onCollapsedChange={collapsible && stage ? setCollapsed : undefined}
    renderDetail={(output) => <OutputReviewItem bookLabel={bookLabel} output={output} outputs={data?.outputs ?? []} disclosure={disclosure} detail inline />} /></>
}
