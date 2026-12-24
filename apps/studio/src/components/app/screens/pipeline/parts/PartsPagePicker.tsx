import type { SplitStatus } from "@/api/client"
import { Trans } from "@lingui/react/macro"
import { CoverageBar } from "@/components/parts/CoverageBar"
import type { ExportPartState } from "@/components/parts/ExportPartControls"
import { EXPORTED_BADGE, PART_BADGE, SplitPagePreview } from "@/components/parts/SplitPagePreview"
import { cn } from "@/lib/utils"
import { PartsExport } from "./PartsExport"

/** "See the book & pick pages": the same export on the left, every page of the PDF on the right. */
export function PartsPagePicker({ label, state, pageCount, status, started }: { label: string; state: ExportPartState; pageCount: number; status: SplitStatus | undefined; started: boolean }) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[392px_minmax(0,1fr)]">
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-[22px] py-5">
        <PartsExport state={state} pageCount={pageCount} status={status} />
        {started && status && <CoverageBar status={status} titleClassName="text-[13px] font-semibold" />}
        <Legend />
      </div>
      <div className="min-h-0 min-w-0 border-l bg-muted/50">
        <SplitPagePreview
          framed={false}
          bookLabel={label}
          startPage={state.startPage}
          endPage={state.endPage}
          plan={state.plan}
          exported={status?.exported}
          onSelectRange={
            state.mode === "custom"
              ? (start, end) => {
                  state.setStartPage(start)
                  state.setEndPage(end)
                  state.setTouched(true)
                }
              : undefined
          }
        />
      </div>
    </div>
  )
}

function Legend() {
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-muted/30 p-3 text-[12.5px] text-muted-foreground">
      <span className="text-[12px] font-medium">
        <Trans>Legend</Trans>
      </span>
      <span className="flex items-center gap-2">
        <span aria-hidden className="size-4 shrink-0 rounded border-2 border-primary" />
        <Trans>Pages in the selected range</Trans>
      </span>
      <span className="flex items-center gap-2">
        <span className={cn("shrink-0 rounded-md px-1.5 py-0.5", PART_BADGE)}>
          <Trans>Part</Trans>
        </span>
        <Trans>Start of an equal-split window</Trans>
      </span>
      <span className="flex items-center gap-2">
        <span className={cn("shrink-0 rounded-md px-1.5 py-0.5", EXPORTED_BADGE)}>
          <Trans>Exported</Trans>
        </span>
        <Trans>Already handed out</Trans>
      </span>
    </div>
  )
}
