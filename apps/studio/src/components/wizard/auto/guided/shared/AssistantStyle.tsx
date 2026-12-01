import { Trans, useLingui } from "@lingui/react/macro"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { useAssistantPrefs } from "@/hooks/use-assistant-prefs"
import { Orb } from "./Orb"
import { useSerious } from "./useSerious"

/**
 * Add Book's top bar: a quick switch for serious mode (the same preference as Settings →
 * Appearance). The button shows the assistant as it is now, small and still.
 */
export function AssistantStyle() {
  const { t } = useLingui()
  const [, setPrefs] = useAssistantPrefs()
  const serious = useSerious()
  const label = t`Assistant style`
  return (
    <Popover>
      <PopoverTrigger
        aria-label={label}
        title={label}
        className="grid size-8 cursor-pointer place-items-center rounded-lg border border-border bg-card/80 backdrop-blur transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/50"
      >
        {serious ? <Orb size={22} still /> : <img src="/add-book/wizard-avatar.png" alt="" aria-hidden draggable={false} className="size-[22px] object-contain" />}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[300px] rounded-xl p-4">
        <label className="flex cursor-pointer items-start gap-3">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[14px] font-semibold">
              <Trans>Serious mode</Trans>
            </span>
            <span className="text-[12.5px] leading-normal text-muted-foreground">
              <Trans>In Add Book, the assistant is a calm light instead of the wizard character.</Trans>
            </span>
          </span>
          <Switch checked={serious} onCheckedChange={(on) => setPrefs({ serious: on })} className="mt-0.5" />
        </label>
      </PopoverContent>
    </Popover>
  )
}
