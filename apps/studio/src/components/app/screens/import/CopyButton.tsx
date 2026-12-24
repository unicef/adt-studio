import type { ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { Check, Copy } from "lucide-react"
import { useCopyText } from "@/components/import/useCopyText"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { BUTTON, MAIN_BUTTON } from "./importLook"

/** Copies a text. Keeps its width while it says how that went. */
export function CopyButton({ value, main, className, children }: { value: string; main?: boolean; className?: string; children: ReactNode }) {
  const { state, copy } = useCopyText(value)
  const Icon = state === "copied" ? Check : Copy
  return (
    <Button type="button" variant={main ? "default" : "outline"} onClick={copy} className={cn(main ? MAIN_BUTTON : BUTTON, className)}>
      <Icon aria-hidden />
      <span className="grid place-items-center [&>*]:col-start-1 [&>*]:row-start-1">
        <span aria-hidden className="invisible">{children}</span>
        <span>{state === "copied" ? <Trans>Copied</Trans> : state === "error" ? <Trans>Copy failed</Trans> : children}</span>
      </span>
    </Button>
  )
}
