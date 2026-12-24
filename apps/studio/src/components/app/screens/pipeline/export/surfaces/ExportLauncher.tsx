import { useLayoutEffect, useState } from "react"
import { Trans } from "@lingui/react/macro"
import { ExportOptionsDialog } from "./options/ExportOptionsDialog"
import { useExportPopoverOpen } from "./exportPopover"
import { useExportFlow } from "./useExportFlow"

function ExportWindow({ label, open, setOpen }: { label: string; open: boolean; setOpen: (open: boolean) => void }) {
  const flow = useExportFlow(label)
  const { watcher, setFormat } = flow
  const current = watcher.preparingFormat ?? watcher.error?.format
  // Opened while an export runs or after one failed, it shows that export.
  useLayoutEffect(() => {
    if (open && current) setFormat(current)
  }, [open, current, setFormat])
  return <ExportOptionsDialog flow={flow} label={label} open={open} onOpenChange={setOpen} />
}

/** The bar's Export. Always on: with no page built, the window still offers the project archive and says why. */
export function ExportLauncher({ label, className }: { label: string; className: string }) {
  const [open, setOpen] = useExportPopoverOpen(label)
  // What the book has is read when the window first opens, and its choices are kept after it closes.
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  return (
    <>
      <button type="button" data-export-button="" className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Trans>Export</Trans>
      </button>
      {opened && <ExportWindow label={label} open={open} setOpen={setOpen} />}
    </>
  )
}
