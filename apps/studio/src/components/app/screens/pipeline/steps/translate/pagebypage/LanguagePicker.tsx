import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import { FOLD, useHeaderFold } from "../../shared/pagebypage/headerFold"
import { Mark } from "../../shared/bookpage/marks"

export interface LanguageChoice {
  code: string
  name: string
  toCheck: number
  untranslated: number
}

/** The language being checked; its menu says under each language what it still needs. */
export function LanguagePicker({ choices, value, from, onChange }: { choices: readonly LanguageChoice[]; value: string; from: string; onChange: (code: string) => void }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const short = useHeaderFold() >= FOLD.picker
  const current = choices.find((choice) => choice.code === value)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t`Language to check`}
          className="inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg bg-muted pr-2.5 pl-3 text-[13.5px] font-semibold whitespace-nowrap text-foreground transition-colors hover:bg-muted-foreground/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span className="max-w-[14em] truncate">{short ? value.toUpperCase() : current?.name}</span>
          <ChevronDown aria-hidden className="size-4 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6} className="w-[310px] rounded-xl p-1.5">
        <p className="px-2.5 pt-1 pb-1.5 text-[12.5px] text-muted-foreground">
          <Trans>From {from}</Trans>
        </p>
        <div role="listbox" aria-label={t`Language to check`} className="flex max-h-[55vh] flex-col overflow-y-auto">
          {choices.map((choice) => (
            <button
              key={choice.code}
              type="button"
              role="option"
              aria-selected={choice.code === value}
              onClick={() => {
                onChange(choice.code)
                setOpen(false)
              }}
              className={cn(
                "flex min-h-[54px] flex-col justify-center gap-0.5 rounded-lg px-2.5 py-1.5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
                choice.code === value && "bg-muted",
              )}
            >
              <span className="truncate text-[14px] text-foreground">{choice.name}</span>
              <span className="flex flex-wrap gap-x-3 text-[13px]">
                {choice.toCheck > 0 && <Mark kind="check">{t`${plural(choice.toCheck, { one: "# to check", other: "# to check" })}`}</Mark>}
                {choice.untranslated > 0 && <Mark kind="missing">{t`${plural(choice.untranslated, { one: "# not translated", other: "# not translated" })}`}</Mark>}
                {choice.toCheck === 0 && choice.untranslated === 0 && (
                  <span className="text-muted-foreground">
                    <Trans>All translated</Trans>
                  </span>
                )}
              </span>
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
