import { useId, useState } from "react"
import { Trans } from "@lingui/react/macro"
import { Loader2, TriangleAlert } from "lucide-react"
import type { ImportFlow } from "@/components/import/useImportFlow"
import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { CopyButton } from "../CopyButton"
import { ErrorDetailsToggle, ErrorText } from "../ErrorDetails"
import { Banner, BUTTON, STATE_HEADING, STATE_NOTE_ID } from "../importLook"

const HEADING = "text-[13.5px] leading-[18px] font-semibold outline-none"
const TEXT = "text-[12.5px] leading-[18px] text-foreground/80"

/** The import while it runs, and why it stopped. */
export function ImportBanner({ flow, title }: { flow: Pick<ImportFlow, "importState" | "importError" | "rawImportError">; title: string }) {
  if (flow.importState === "importing") return <Importing title={title} />
  if (flow.importState === "failed" && flow.importError) return <Failed hint={flow.importError.hint} rawError={flow.rawImportError} />
  return null
}

function Importing({ title }: { title: string }) {
  return (
    <Banner
      tone="blue"
      icon={<Loader2 className="animate-spin motion-reduce:animate-none" />}
      actions={(
        <div aria-hidden className="relative h-1.5 w-60 overflow-hidden rounded-full bg-border">
          <div className="absolute inset-y-0 left-0 w-2/5 rounded-full bg-brand-700 motion-safe:animate-indeterminate" />
        </div>
      )}
    >
      <h2 {...STATE_HEADING} aria-describedby={`${STATE_NOTE_ID}-import`} className={HEADING}><Trans>Creating {title}…</Trans></h2>
      <p id={`${STATE_NOTE_ID}-import`} className={TEXT}><Trans>Large books can take a minute. Keep this window open.</Trans></p>
    </Banner>
  )
}

function Failed({ hint, rawError }: { hint: string; rawError: string | null }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  return (
    <Banner
      tone="red"
      icon={<TriangleAlert />}
      actions={rawError && (
        <>
          {open && <CopyButton value={rawError}><Trans>Copy</Trans></CopyButton>}
          <ErrorDetailsToggle open={open} panelId={panelId} onToggle={() => setOpen(!open)} className={cn(buttonVariants({ variant: "outline" }), BUTTON)} />
        </>
      )}
      below={rawError && <div className="pl-[30px]"><ErrorText id={panelId} open={open} message={rawError} /></div>}
    >
      <h2 {...STATE_HEADING} aria-describedby={`${STATE_NOTE_ID}-import`} className={HEADING}><Trans>The import didn’t finish</Trans></h2>
      <p id={`${STATE_NOTE_ID}-import`} className={TEXT}>{hint}</p>
    </Banner>
  )
}
