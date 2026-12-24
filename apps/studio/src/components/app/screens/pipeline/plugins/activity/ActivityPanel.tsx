import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import * as Menu from "@radix-ui/react-dropdown-menu"
import { Trans, useLingui } from "@lingui/react/macro"
import { collectLeafNodes, type ContentNodeData } from "@adt/types"
import { ChevronLeft, ListOrdered, Loader2, MoreHorizontal, Pencil, Play, RefreshCw, Undo2 } from "lucide-react"
import { DraftConflict } from "@/components/pipeline/components/DraftConflict"
import type { ActivityAnchor } from "@/components/pipeline/stages/storyboard/components/activity-link"
import { ClassicActivityPanel } from "@/components/pipeline/stages/storyboard/components/ClassicActivityPanel"
import { EditableActivityPanel, type ActivityStepEditor } from "@/components/pipeline/stages/storyboard/components/EditableActivityPanel"
import { changedActivityTexts } from "@/components/pipeline/stages/storyboard/lib/activity-edits"
import type { SectioningData } from "@/components/pipeline/stages/storyboard/lib/section-element-edits"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { toast } from "@/components/ui/sonner"
import { useActivitySession, storedActivity, type ActivityDraft } from "@/components/app/screens/pipeline/canvas/activity/ActivitySession"
import { useCanvasEditing } from "@/components/app/screens/pipeline/canvas/editing/CanvasEditing"
import { itemClass, menuClass } from "@/components/app/screens/pipeline/canvas/tools/StoryboardTools"
import { SegmentedTabs, tabPanelProps } from "@/components/app/screens/pipeline/shared/SegmentedTabs"
import { useActivityStructure, useConvertEditableActivity, useEditableActivities, useSetEditableActivityPresentation } from "@/hooks/use-editable-activities"
import { usePage } from "@/hooks/use-pages"
import { cn, scrollBehavior } from "@/lib/utils"
import { StepEditor } from "./StepEditor"

/** The button that opened the panel gets the focus back when it closes. */
export const EDIT_ACTIVITY_ID = "edit-activity"

const CONVERTIBLE = ["activity_fill_in_the_blank", "activity_multiple_choice", "activity_true_false", "activity_open_ended_answer", "activity_underline_text"]
const DEFAULT_ACCENT = "#2563EB"

function Card({ tone = "plain", title, children }: { tone?: "plain" | "amber"; title: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-xl border bg-card p-3 text-[12px] leading-snug text-muted-foreground",
        tone === "amber" && "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200",
      )}
    >
      <p className={cn("text-[12.5px] font-semibold", tone === "plain" && "text-foreground")}>{title}</p>
      {children}
    </div>
  )
}

function Footer({ dirty, saving, conflict = false, onSave, onDiscard }: { dirty: boolean; saving: boolean; conflict?: boolean; onSave: () => void; onDiscard: () => void }) {
  return (
    <div className="flex shrink-0 gap-2 border-t px-4 py-3">
      <Button variant="quiet" size="compact" disabled={!dirty || saving} onClick={onDiscard}>
        <Trans>Discard</Trans>
      </Button>
      <Button size="compact" className="flex-1 bg-foreground font-semibold text-background hover:bg-foreground/90" disabled={!dirty || saving || conflict} onClick={onSave}>
        {saving && <Loader2 className="animate-spin motion-reduce:animate-none" />}
        {saving ? <Trans>Saving…</Trans> : <Trans>Save activity</Trans>}
      </Button>
    </div>
  )
}

/** Tells the rest of the Storyboard what the step editor holds, so it can be saved when the editor is out of sight. */
function ReportDraft({ editor, pageId, sectionIndex, onReport }: { editor: ActivityStepEditor; pageId: string; sectionIndex: number; onReport: (draft: ActivityDraft | null) => void }) {
  const { dirty, saving } = editor
  const conflict = !!editor.conflict
  const latest = useRef(editor)
  useLayoutEffect(() => {
    latest.current = editor
  })
  useEffect(() => {
    onReport(dirty ? { pageId, sectionIndex, saving, conflict, save: () => latest.current.save(), discard: () => latest.current.discard() } : null)
  }, [dirty, saving, conflict, pageId, sectionIndex, onReport])
  useEffect(() => () => onReport(null), [onReport])
  return null
}

/**
 * The activity open in the panel on the right, to change it or to try it. An activity with unsaved steps stays here,
 * out of sight, while something else shows: its draft lives in its editor.
 */
export function ActivityPanel({ label }: { label: string }) {
  const session = useActivitySession()
  const { selection } = useCanvasEditing()
  const target = session?.draft ?? session?.open
  if (!session || !target) return null
  const { open } = session
  const visible = !selection && !!open && open.pageId === target.pageId && open.sectionIndex === target.sectionIndex
  return <OpenActivityPanel key={`${target.pageId}-${target.sectionIndex}`} label={label} pageId={target.pageId} sectionIndex={target.sectionIndex} visible={visible} />
}

function OpenActivityPanel({ label, pageId, sectionIndex, visible }: { label: string; pageId: string; sectionIndex: number; visible: boolean }) {
  const { t } = useLingui()
  const session = useActivitySession()!
  const editing = useCanvasEditing()
  const page = usePage(label, pageId).data
  const { data: stored } = useEditableActivities(label, pageId)
  const convert = useConvertEditableActivity(label, pageId)
  const present = useSetEditableActivityPresentation(label, pageId)
  const [confirming, setConfirming] = useState(false)
  const idBase = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const { mode, close, linkFromPanel, reportDraft } = session

  const here = editing.pageId === pageId
  const savedSection = (page?.sectioningTree as SectioningData | null | undefined)?.sections[sectionIndex]
  const section = here ? (editing.sectionTree as SectioningData | null)?.sections[sectionIndex] : savedSection
  const built = page?.rendering?.sections.find((candidate) => candidate.sectionIndex === sectionIndex)
  const renderingVersion = page?.versions.rendering ?? 0
  const entry = storedActivity(stored?.activities, sectionIndex, section?.sectionType)
  const stepByStep = Boolean(entry?.enabled)

  const structure = useActivityStructure(label, pageId, sectionIndex, renderingVersion, !stepByStep && !!stored && !!page)
  // The grouping of the version before stays until the new one is here: the fields keep their place after a save.
  const kept = useRef(structure.data)
  if (structure.data) kept.current = structure.data
  const grouping = structure.data ?? kept.current

  const nodes = section?.nodes as ContentNodeData[] | undefined
  const leaves = useMemo(() => (nodes ? collectLeafNodes(nodes).filter((leaf) => !leaf.isPruned) : []), [nodes])
  const draftHtml = here ? editing.draftHtml(sectionIndex) : undefined
  const texts = useMemo(
    () => changedActivityTexts({ html: built?.html, nodes: savedSection?.nodes }, { html: draftHtml ?? built?.html, nodes }),
    [built?.html, savedSection?.nodes, draftHtml, nodes],
  )

  useEffect(() => {
    if (visible) heading.current?.focus({ preventScroll: true })
  }, [visible])

  const back = useCallback(() => {
    close()
    requestAnimationFrame(() => document.getElementById(EDIT_ACTIVITY_ID)?.focus({ preventScroll: true }))
  }, [close])

  const { frame } = editing
  const pick = useCallback(
    (anchor: ActivityAnchor | null) => {
      linkFromPanel(anchor)
      const rect = anchor && frame(sectionIndex)?.getAnchorViewportRect(anchor)
      const container = document.querySelector(`[data-canvas-section="${sectionIndex}"]`)?.closest("[data-radix-scroll-area-viewport]")
      if (!rect || !container) return
      const view = container.getBoundingClientRect()
      if (rect.top >= view.top + 24 && rect.bottom <= view.bottom - 24) return
      container.scrollBy({ top: rect.top - view.top - (view.height - rect.height) / 2, behavior: scrollBehavior() })
    },
    [linkFromPanel, frame, sectionIndex],
  )

  const lockReason = editing.lockReason
  const working = convert.isPending || present.isPending
  const draft = session.draft
  const blocked = lockReason ?? (editing.dirty || editing.saving || draft ? t`Save or discard your changes first` : working ? t`Wait for the current operation to finish.` : null)
  const failed = (error: unknown, fallback: string) => toast.error(error instanceof Error && error.message ? error.message : fallback)

  const makeSteps = (rebuilding: boolean) => {
    if (blocked) return
    convert.mutate(sectionIndex, {
      onSuccess: ({ warnings }) => {
        toast.success(rebuilding ? t`Rebuilt from the page` : t`Converted to a step-by-step activity`)
        if (warnings.length > 0) toast.warning(warnings.join(" "))
      },
      onError: (error) => failed(error, rebuilding ? t`Rebuild failed` : t`Conversion failed`),
    })
  }
  // Steps made before are kept while the classic version shows, so going back to them doesn't make them again.
  const startSteps = () => {
    if (!entry) return makeSteps(false)
    if (!blocked) present.mutate({ sectionIndex, enabled: true }, { onError: (error) => failed(error, t`Switching presentation failed`) })
  }
  const backToClassic = () => {
    if (!blocked) present.mutate({ sectionIndex, enabled: false }, { onError: (error) => failed(error, t`Switching presentation failed`) })
  }

  const dirty = stepByStep ? !!draft : editing.dirty
  const trying = mode === "try"
  const outdated = stepByStep && entry?.sourceRenderingVersion !== undefined && entry.sourceRenderingVersion !== renderingVersion
  const convertible = !!section && CONVERTIBLE.includes(section.sectionType)
  const askRebuild = () => setConfirming(true)

  const tryCards = trying && (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pt-1 pb-6">
      <Card title={t`Answer it like a reader`}>
        <p>
          <Trans>Click on the page. Your answers here don't change the book.</Trans>
        </p>
      </Card>
      {dirty && (
        <Card tone="amber" title={t`You are trying the saved version`}>
          <p>
            <Trans>Save your changes to try them.</Trans>
          </p>
        </Card>
      )}
    </div>
  )

  return (
    <div className={cn("min-h-0 flex-1 flex-col", visible ? "flex" : "hidden")}>
      <div className="flex shrink-0 items-center gap-1 px-2.5 pt-1.5 pb-2">
        <button type="button" onClick={back} aria-label={t`Back to the section`} title={t`Back to the section`} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground">
          <ChevronLeft className="size-4" />
        </button>
        <h3 ref={heading} tabIndex={-1} className="min-w-0 flex-1 truncate text-[14px] font-semibold outline-none">
          {stepByStep ? <Trans>Step-by-step activity</Trans> : <Trans>Activity</Trans>}
        </h3>
        {stepByStep && (
          <Menu.Root modal={false}>
            <Menu.Trigger asChild>
              <button type="button" aria-label={t`More for this activity`} title={t`More for this activity`} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground data-[state=open]:bg-muted">
                {working ? <Loader2 className="size-4 animate-spin motion-reduce:animate-none" /> : <MoreHorizontal className="size-4" />}
              </button>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content side="bottom" align="end" sideOffset={6} collisionPadding={12} className={cn(menuClass, "w-[270px]")}>
                {blocked && <Menu.Label className="px-2 py-1 text-[11.5px] leading-snug text-amber-700 dark:text-amber-400">{blocked}</Menu.Label>}
                <Menu.Item className={itemClass} disabled={!!blocked} onSelect={askRebuild}>
                  <RefreshCw className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <span className="flex flex-col">
                    <Trans>Rebuild from page…</Trans>
                    <span className="text-[11.5px] leading-snug text-muted-foreground">
                      <Trans>Replaces your changes to steps, answers and feedback</Trans>
                    </span>
                  </span>
                </Menu.Item>
                <Menu.Item className={itemClass} disabled={!!blocked} onSelect={backToClassic}>
                  <Undo2 className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                  <span className="flex flex-col">
                    <Trans>Back to classic activity</Trans>
                    <span className="text-[11.5px] leading-snug text-muted-foreground">
                      <Trans>Your steps are kept for later</Trans>
                    </span>
                  </span>
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        )}
      </div>
      <div className="shrink-0 px-4 pb-3">
        <SegmentedTabs
          idBase={idBase}
          label={t`Edit or try the activity`}
          value={mode}
          onChange={session.setMode}
          tabs={[
            {
              value: "edit",
              label: (
                <>
                  <Pencil className="size-3.5" />
                  <Trans>Edit</Trans>
                </>
              ),
            },
            {
              value: "try",
              label: (
                <>
                  <Play className="size-3.5" />
                  <Trans>Try it</Trans>
                </>
              ),
            },
          ]}
        />
      </div>
      {lockReason && (
        <p role="status" className="shrink-0 px-4 pb-3 text-[12px] leading-snug text-amber-700 dark:text-amber-400">
          {lockReason}
        </p>
      )}

      <fieldset disabled={!!lockReason} {...tabPanelProps(idBase, mode)} className="flex min-h-0 min-w-0 flex-1 flex-col">
        {!stored || !section || (!stepByStep && structure.isPending && !grouping) ? (
          <p role="status" className="flex items-center gap-2 px-4 py-2 text-[12.5px] text-muted-foreground">
            <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
            <Trans>Loading…</Trans>
          </p>
        ) : stepByStep || draft ? (
          <EditableActivityPanel
            open={visible}
            onClose={back}
            bookLabel={label}
            pageId={pageId}
            sectionIndex={sectionIndex}
            activity={entry}
            version={stored.version}
            activities={stored.activities}
            paletteAccent={stored.paletteAccent ?? DEFAULT_ACCENT}
          >
            {(editor) => (
              <>
                <ReportDraft editor={editor} pageId={pageId} sectionIndex={sectionIndex} onReport={reportDraft} />
                {editor.checkingLatest && (
                  <p role="status" className="px-4 pb-2 text-[12px] text-muted-foreground">
                    <Trans>Checking the latest saved version…</Trans>
                  </p>
                )}
                {!editor.checkingLatest && editor.error && (
                  <div className="max-h-[60%] shrink-0 overflow-y-auto px-4 pb-3">
                    <DraftConflict column error={editor.error} paths={editor.conflict?.paths} onResolve={editor.resolve} wholeActivity={editor.conflict?.paths.some((path) => /^\/[^/]+$/.test(path))} />
                  </div>
                )}
                {tryCards}
                <div className={cn("min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pt-1 pb-6 [scrollbar-width:thin]", trying ? "hidden" : "flex")}>
                  {outdated && (
                    <Card tone="amber" title={t`The page was edited`}>
                      <p>
                        <Trans>Its steps are from before.</Trans>
                      </p>
                      <Button variant="quiet" size="xs" className="mt-1 self-start" disabled={!!blocked} title={blocked ?? undefined} onClick={askRebuild}>
                        <Trans>Rebuild…</Trans>
                      </Button>
                    </Card>
                  )}
                  <StepEditor editor={editor} name={`${pageId}-${sectionIndex}`} />
                </div>
                <Footer dirty={editor.dirty} saving={editor.saving} conflict={!!editor.conflict} onSave={editor.save} onDiscard={editor.discard} />
              </>
            )}
          </EditableActivityPanel>
        ) : (
          <>
            {tryCards}
            <ClassicActivityPanel
              open={visible && !trying}
              onClose={back}
              bookLabel={label}
              leaves={leaves}
              answers={editing.activityAnswers(sectionIndex)}
              structure={grouping?.activity ?? null}
              outline={grouping?.outline ?? null}
              sectionType={section.sectionType}
              activityTypes={undefined}
              onChangeType={() => {}}
              onRegenerate={() => {}}
              canRegenerate={false}
              onTextEdited={(dataId, text) => editing.editActivityText(sectionIndex, dataId, text)}
              onAnswerEdited={(itemId, value) => editing.editActivityAnswers(sectionIndex, { [itemId]: value })}
              onAnswersEdited={(patch) => editing.editActivityAnswers(sectionIndex, patch)}
              linkedAnchor={session.link.linked}
              hoveredAnchor={session.link.hovered}
              linkedFromPage={session.link.fromPage}
              onAnchorSelect={pick}
              onAnchorHover={session.hoverLink}
              dirty={editing.dirty}
              saving={editing.saving}
              onSave={() => void editing.save()}
              onDiscard={editing.discard}
              embedded={{
                texts,
                loading: structure.isFetching,
                after: convertible && (
                  <div className="flex flex-col gap-2 border-t pt-4">
                    <Button variant="quiet" size="compact" disabled={!!blocked} title={blocked ?? undefined} onClick={startSteps}>
                      {working ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <ListOrdered />}
                      {working ? <Trans>Converting…</Trans> : <Trans>Convert to step-by-step</Trans>}
                    </Button>
                    <p className="text-[12px] text-muted-foreground">{blocked && !working ? blocked : <Trans>Readers then answer one question at a time.</Trans>}</p>
                  </div>
                ),
              }}
            />
            <Footer dirty={editing.dirty} saving={editing.saving} onSave={() => void editing.save()} onDiscard={editing.discard} />
          </>
        )}
      </fieldset>

      {confirming && (
        <Dialog open onOpenChange={(open) => !open && setConfirming(false)}>
          <DialogContent className="max-w-[480px]">
            <DialogHeader>
              <DialogTitle className="pr-8">
                <Trans>Rebuild this step-by-step activity from the page?</Trans>
              </DialogTitle>
              <DialogDescription>
                <Trans>Any manual edits to the steps, answers, or feedback will be replaced.</Trans>
              </DialogDescription>
            </DialogHeader>
            {blocked && (
              <p role="status" className="text-[12.5px] text-amber-700 dark:text-amber-400">
                {blocked}
              </p>
            )}
            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
                <Trans>Cancel</Trans>
              </Button>
              <Button
                size="sm"
                className="bg-foreground text-background hover:bg-foreground/90"
                disabled={!!blocked}
                onClick={() => {
                  setConfirming(false)
                  makeSteps(true)
                }}
              >
                <Trans>Rebuild</Trans>
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
