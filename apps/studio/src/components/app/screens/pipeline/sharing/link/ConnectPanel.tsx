import { Trans } from "@lingui/react/macro"
import { Cloud, LogIn, ShieldCheck, Sparkles } from "lucide-react"
import { PublishingSettingsLink } from "@/components/pipeline/stages/publish/PublishingSettingsLink"
import { cn } from "@/lib/utils"
import { PanelTitle, PRIMARY, Small } from "./parts"

/** No Cloudflare account yet: the one thing that comes first, and what it involves. */
export function ConnectPanel() {
  const steps = [
    { icon: LogIn, words: <Trans>Sign in at Cloudflare — it's free</Trans> },
    { icon: ShieldCheck, words: <Trans>Choose Allow when Cloudflare asks</Trans> },
    { icon: Sparkles, words: <Trans>The Studio sets up the rest</Trans> },
  ]
  return (
    <div data-testid="sharing-not-connected" className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <PanelTitle>
          <Trans>Connect Cloudflare to share</Trans>
        </PanelTitle>
        <Small className="text-[14px] leading-[21px]">
          <Trans>Books are shared from a free Cloudflare account of your own, connected once for the whole Studio.</Trans>
        </Small>
      </div>
      <ol className="flex list-none flex-col gap-3 border-y py-4">
        {steps.map(({ icon: Icon, words }, index) => (
          <li key={index} className="flex items-center gap-3 text-[14px] text-foreground">
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-400/15 dark:text-indigo-300">
              <Icon className="size-4" />
            </span>
            {words}
          </li>
        ))}
      </ol>
      <PublishingSettingsLink className={cn(PRIMARY, "h-11 w-full text-[14.5px]")}>
        <Cloud aria-hidden />
        <Trans>Set up sharing</Trans>
      </PublishingSettingsLink>
      <Small className="text-center">
        <Trans>Takes about a minute, and it's free. Opens Settings, Sharing.</Trans>
      </Small>
    </div>
  )
}
