import { useLingui } from "@lingui/react/macro"
import { Database, Globe, Scissors, X, type LucideIcon } from "lucide-react"
import { CARD, TONE_TEXT } from "./importLook"
import { cn } from "@/lib/utils"

/** The archives ADT Studio imports. With `missing`, each also says what was looked for and not found in the file. */
export function ArchiveTypes({ missing }: { missing: boolean }) {
  const { t } = useLingui()
  const types: Array<{ icon: LucideIcon; name: string; description: string; lookedFor: string }> = [
    {
      icon: Database,
      name: t`Project backup`,
      description: t`A whole project saved from ADT Studio, with its database and PDF.`,
      lookedFor: t`Not found: a .db file and the PDF at the top level`,
    },
    {
      icon: Scissors,
      name: t`Completed book part`,
      description: t`A page range that was split off, finished, and exported to merge back.`,
      lookedFor: t`Not found: part.json, config.yaml and the PDF`,
    },
    {
      icon: Globe,
      name: t`ADT Web export`,
      description: t`The published web book, including one edited outside ADT Studio.`,
      lookedFor: t`Not found: manifest.json from an ADT Web export`,
    },
  ]
  return (
    <ul className={cn(CARD, "grid shrink-0 grid-cols-3 divide-x")}>
      {types.map(({ icon: Icon, name, description, lookedFor }) => (
        <li key={name} className="flex items-start gap-3 px-[18px] py-4">
          <span className="grid size-[34px] shrink-0 place-items-center rounded-[10px] bg-muted">
            <Icon aria-hidden className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13.5px] leading-[18px] font-semibold">{name}</p>
            <p className="text-[12.5px] leading-[18px] text-muted-foreground">{description}</p>
            {missing && (
              <p className={cn("mt-1.5 flex items-start gap-1.5 text-[12px] leading-[17px]", TONE_TEXT.red)}>
                <X aria-hidden className="mt-0.5 size-3 shrink-0" />
                {lookedFor}
              </p>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
