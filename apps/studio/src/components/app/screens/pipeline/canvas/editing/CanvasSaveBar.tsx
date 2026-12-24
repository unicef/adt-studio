import { useEffect, useRef } from "react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { Loader2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { useRightPanelOpen } from "@/components/app/screens/pipeline/shared/panelFit"
import { useOpenHumanPanel, useRightPanelTab } from "@/components/app/screens/pipeline/shared/rightPanelTab"
import { useActivitySession } from "../activity/ActivitySession"
import { useCanvasEditing } from "./CanvasEditing"
import { useStoryboardTools } from "../tools/StoryboardToolsContext"

interface CanvasSaveBarProps {
  /** The panel on the right is put away by the canvas. */
  panelHidden?: boolean
  onShowPanel?: () => void
}

export function CanvasSaveBar({ panelHidden = false, onShowPanel }: CanvasSaveBarProps) {
  const { t } = useLingui()
  const editing = useCanvasEditing()
  const { keptPages, openPage } = editing
  const lockReason = editing.lockReason ?? (editing.outrun ? t`The saved content changed` : null)
  const session = useActivitySession()
  const [rightOpen] = useRightPanelOpen()
  const [rightTab] = useRightPanelTab()
  const tools = useStoryboardTools()
  // The activity's panel has its own Save and Discard: this bar leaves what they cover to them while they show.
  const open = rightOpen && !panelHidden && rightTab === "edit" && !editing.selection ? session?.open : null
  const steps = open || !session?.draft ? null : session.draft
  const openType = open ? editing.sectionTree?.sections[open.sectionIndex]?.sectionType : undefined
  const inPanel = !!open && !session?.draft && !session?.stepper(open.sectionIndex, openType)
  const dirty = (editing.dirty && !inPanel) || !!steps
  const saving = (editing.saving && !inPanel) || !!steps?.saving
  const openHuman = useOpenHumanPanel()
  // Someone else saved the same steps first: the question about it is in the panel, which may be out of sight.
  const askWhichSteps = () => {
    if (!steps) return
    onShowPanel?.()
    openHuman()
    session?.show(steps.sectionIndex, "edit")
  }
  const askRef = useRef(askWhichSteps)
  useEffect(() => {
    askRef.current = askWhichSteps
  })
  const conflict = !!session?.draft?.conflict
  useEffect(() => {
    if (conflict) askRef.current()
  }, [conflict])
  const save = () => {
    if (editing.dirty) void editing.save()
    if (steps?.conflict) askWhichSteps()
    else steps?.save()
  }
  const discard = () => {
    if (editing.dirty) editing.discard()
    steps?.discard()
  }
  // Another page kept its changes because they couldn't be saved: this page's own bar comes first.
  const kept = keptPages[0]
  const elsewhere = !dirty && !saving && !inPanel && !!kept
  const visible = dirty || saving || elsewhere
  const keptText = !elsewhere
    ? ""
    : keptPages.length === 1
      ? t`Page ${kept.pageNumber} has changes that couldn't be saved`
      : t`${plural(keptPages.length, { one: "# page has changes that couldn't be saved", other: "# pages have changes that couldn't be saved" })}`
  const lift = tools?.htmlVisible ? tools.htmlHeight + 12 : 0
  return (
    <>
    <p role="alert" className="sr-only">{keptText}</p>
    <div
      aria-hidden={!visible}
      inert={!visible}
      className={cn(
        "pointer-events-none absolute inset-x-0 z-30 flex justify-center transition-[opacity,transform,bottom] duration-300 ease-out motion-reduce:transition-none",
        visible ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
      )}
      style={{ bottom: 104 + lift }}
    >
      <div className="pointer-events-auto flex items-center gap-2 rounded-full border bg-card/95 py-1 pl-4 pr-1 text-[12px] shadow-[0_14px_36px_-16px_rgba(0,0,0,0.45)] backdrop-blur-md">
        <span className={cn("size-1.5 rounded-full", elsewhere ? "bg-destructive" : "bg-amber-500")} />
        {elsewhere ? (
          <>
            <span className="font-medium">{keptText}</span>
            <button
              type="button"
              onClick={() => openPage(kept.pageId)}
              className="rounded-full bg-foreground px-3.5 py-1.5 font-semibold text-background transition-transform duration-150 hover:scale-[1.02] active:scale-95"
            >
              {t`Open page ${kept.pageNumber}`}
            </button>
          </>
        ) : (
          <>
            <span className="font-medium">
              <Trans>Unsaved changes on this page</Trans>
            </span>
            <button
              type="button"
              onClick={discard}
              disabled={saving}
              className="rounded-full px-3 py-1.5 font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <Trans>Discard</Trans>
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving || lockReason !== null}
              title={lockReason ?? undefined}
              className="flex items-center gap-1.5 rounded-full bg-foreground px-3.5 py-1.5 font-semibold text-background transition-transform duration-150 hover:scale-[1.02] active:scale-95 disabled:opacity-70"
            >
              {saving && <Loader2 className="size-3.5 animate-spin" />}
              <Trans>Save</Trans>
            </button>
          </>
        )}
      </div>
    </div>
    </>
  )
}
