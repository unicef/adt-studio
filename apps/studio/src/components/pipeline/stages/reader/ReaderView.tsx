import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Trans, useLingui } from "@lingui/react/macro"
import { Globe, RefreshCw, SlidersHorizontal, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LoadingState } from "@/components/pipeline/components/LoadingState"
import { StageBlockedState } from "@/components/pipeline/components/StageBlockedState"
import { useStepHeader } from "@/components/pipeline/components/StepViewRouter"
import { usePages } from "@/hooks/use-pages"
import { useDeviceView } from "../storyboard/components/style-editor/device-breakpoint"
import { HeaderControls } from "./components/HeaderControls"
import { LayoutDropZones } from "./components/LayoutDnd/LayoutDropZones"
import { LayoutPalette } from "./components/LayoutDnd/LayoutPalette"
import { ReaderOptionsDrawer } from "./components/ReaderOptionsDrawer/ReaderOptionsDrawer"
import { ReaderPreviewFrame } from "./components/ReaderPreviewFrame"
import { SaveBar } from "./components/SaveBar"
import { useReaderPreview } from "./hooks/use-reader-preview"
import { useReaderUiDraft } from "./hooks/use-reader-ui-draft"
import { useReaderWorkspace } from "./ReaderWorkspace/use-reader-workspace"

export function ReaderView({ bookLabel }: { bookLabel: string }) {
  const { t } = useLingui()
  const { data: pages, isLoading } = usePages(bookLabel)
  const workspace = useReaderWorkspace(bookLabel)
  const draft = useReaderUiDraft(bookLabel)
  const preview = useReaderPreview(bookLabel, draft.value)
  const [optionsOpen, setOptionsOpen] = useState(false)
  // eslint-disable-next-line lingui/no-unlocalized-strings -- storage scope key, not UI copy
  const [device, setDevice] = useDeviceView(`${bookLabel}:reader`, "desktop")
  const { headerSlotEl } = useStepHeader()

  useEffect(() => {
    if (!draft.dirty) return
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [draft.dirty])

  if (isLoading || draft.isLoading) return <LoadingState stageSlug="reader" label={<Trans>Loading reader...</Trans>} />
  if (!(pages ?? []).some((page) => page.hasRendering)) {
    return <StageBlockedState bookLabel={bookLabel} reason="storyboard-missing" stageLabel={<Trans>Reader</Trans>} />
  }

  const followsGlobal = workspace.tree.data?.followsGlobal
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {headerSlotEl ? createPortal(<HeaderControls device={device} onDeviceChange={setDevice} />, headerSlotEl) : null}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-background px-3 py-1.5 text-xs">
        <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        {followsGlobal === false ? (
          <>
            <span><Trans>This book has its own reader. Global changes no longer reach it.</Trans></span>
            <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={workspace.followGlobal.isPending} onClick={() => workspace.followGlobal.mutate()}>
              <Trans>Follow the global reader again</Trans>
            </Button>
          </>
        ) : (
          <span><Trans>This book follows the global reader. Saving a change gives it its own copy.</Trans></span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {preview.compiling && <span className="text-muted-foreground"><Trans>Compiling...</Trans></span>}
          <Button size="sm" variant="ghost" className="h-7 px-2" onClick={preview.reload} title={t`Reload the preview`} aria-label={t`Reload the preview`}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          <SaveBar draft={draft} />
          <Button size="sm" variant={optionsOpen ? "secondary" : "outline"} className="h-7 px-2 text-xs" aria-pressed={optionsOpen} onClick={() => setOptionsOpen((open) => !open)}>
            <SlidersHorizontal className="mr-1 h-3.5 w-3.5" />
            <Trans>Options</Trans>
          </Button>
        </div>
      </div>

      {draft.invalidSaved && (
        <div role="alert" className="shrink-0 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <Trans>The saved reader design is not valid, so the defaults are shown. Saving replaces it.</Trans>
        </div>
      )}
      {preview.compileErrors.length > 0 && (
        <div role="alert" className="max-h-32 shrink-0 overflow-y-auto border-b border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <p className="mb-1 font-medium"><Trans>The reader does not compile. The preview shows the last version that did.</Trans></p>
          <ul className="space-y-0.5">
            {preview.compileErrors.map((error, index) => (
              <li key={index}>
                {error.path ? <span className="font-mono">{error.path}:{error.line} </span> : null}
                {error.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.crash !== null && (
        <div role="alert" className="flex shrink-0 items-start gap-2 border-b border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <p><Trans>The reader interface stopped working: {preview.crash}</Trans></p>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="relative min-w-0 flex-1 bg-muted/20">
          <ReaderPreviewFrame preview={preview} device={device} overlay={<LayoutDropZones draft={draft} />} />
          <LayoutPalette draft={draft} />
        </div>
        {optionsOpen && (
          <div className="absolute inset-y-0 right-0 z-30 duration-200 animate-in slide-in-from-right">
            <ReaderOptionsDrawer draft={draft} onClose={() => setOptionsOpen(false)} />
          </div>
        )}
      </div>
    </div>
  )
}
