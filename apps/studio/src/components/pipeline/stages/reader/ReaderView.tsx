import { useState } from "react"
import { createPortal } from "react-dom"
import { Trans, useLingui } from "@lingui/react/macro"
import { Palette, RefreshCw, RotateCcw, SlidersHorizontal, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { cn } from "@/lib/utils"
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
import { useReaderPreview } from "./hooks/use-reader-preview"
import { useReaderUiDraft, type ReaderColorMode } from "./hooks/use-reader-ui-draft"

export function ReaderView({ bookLabel }: { bookLabel: string }) {
  const { t } = useLingui()
  const { data: pages, isLoading } = usePages(bookLabel)
  const draft = useReaderUiDraft(bookLabel)
  const [colorMode, setColorMode] = useState<ReaderColorMode>("light")
  const preview = useReaderPreview(bookLabel, draft.value, colorMode)
  const [optionsOpen, setOptionsOpen] = useState(false)
  // eslint-disable-next-line lingui/no-unlocalized-strings -- storage scope key, not UI copy
  const [device, setDevice] = useDeviceView(`${bookLabel}:reader`, "desktop")
  const { headerSlotEl } = useStepHeader()

  const customized = draft.customized

  useFloatingSave({
    id: "reader-ui",
    dirty: draft.dirty,
    saving: draft.isSaving,
    onSave: draft.save,
    onSaveStay: draft.saveAndStay,
    onDiscard: draft.discard,
  })

  if (draft.unavailable) {
    return (
      <div role="status" className="flex h-full items-center justify-center p-8">
        <div className="flex max-w-md flex-col items-center gap-3 text-center">
          <Palette className="h-8 w-8 text-muted-foreground" />
          <h3 className="text-sm font-semibold"><Trans>Reader design is not available in this version</Trans></h3>
          <p className="text-sm text-muted-foreground">
            <Trans>This installation of ADT Studio cannot change the reader yet. Books use the default reader. A book whose reader was designed in another installation cannot be exported here.</Trans>
          </p>
        </div>
      </div>
    )
  }
  if (isLoading || draft.isLoading) return <LoadingState stageSlug="reader" label={<Trans>Loading reader...</Trans>} />
  if (!(pages ?? []).some((page) => page.hasRendering)) {
    return <StageBlockedState bookLabel={bookLabel} reason="storyboard-missing" stageLabel={<Trans>Reader</Trans>} />
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {headerSlotEl ? createPortal(<HeaderControls device={device} onDeviceChange={setDevice} />, headerSlotEl) : null}
      <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-background px-3 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <Palette className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{customized ? <Trans>Custom design for this book</Trans> : <Trans>Using the default reader</Trans>}</span>
        </span>
        {draft.saveError ? <span className="truncate text-red-600">{draft.saveError}</span> : null}
        <div className="ml-auto flex items-center gap-1">
          {customized ? (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={draft.resetToDefaults} title={t`Back to the default reader`}>
              <Trans>Reset to default</Trans>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-7 p-0"
            onClick={preview.reload}
            title={preview.compiling ? t`Compiling...` : t`Reload the preview`}
            aria-label={t`Reload the preview`}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", preview.compiling && "animate-spin")} />
          </Button>
          <div className="mx-1 h-4 w-px bg-border" />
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
        <div className={cn("relative min-w-0 flex-1 bg-muted/20 transition-[padding] duration-200", draft.dirty && "pb-16")}>
          <ReaderPreviewFrame preview={preview} device={device} overlay={<LayoutDropZones draft={draft} />} />
          <LayoutPalette draft={draft} />
        </div>
        {optionsOpen && (
          <div className="relative z-30 shrink-0 duration-200 animate-in slide-in-from-right">
            <ReaderOptionsDrawer draft={draft} colorMode={colorMode} onColorModeChange={setColorMode} onClose={() => setOptionsOpen(false)} />
          </div>
        )}
      </div>
    </div>
  )
}
