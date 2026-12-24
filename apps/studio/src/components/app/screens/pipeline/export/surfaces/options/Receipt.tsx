import type { ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { FileDown, Languages, Package, type LucideIcon } from "lucide-react"
import { getDisplayName } from "@/lib/languages"
import { useFormatMeta } from "../ExportParts"
import { useOptionText } from "./optionMeta"
import type { ExportOptions } from "./useExportOptions"
import type { ExportFlow } from "../useExportFlow"

function Line({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <li className="flex h-[25px] items-center gap-2.5 text-[13px]">
      <Icon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {children}
    </li>
  )
}

/** What the file will hold, so far. */
export function Receipt({ flow, options }: { flow: ExportFlow; options: ExportOptions }) {
  const { t } = useLingui()
  const text = useOptionText()
  const meta = useFormatMeta(flow, flow.format)
  const on = options.features.filter((feature) => feature.on).map((feature) => text.name(feature.slug))
  const { included, opensIn, all } = options.languages
  return (
    <ul className="flex flex-col">
      <Line icon={FileDown}>
        <span className="min-w-0 flex-1 truncate">{meta.label}</span>
        <span className="shrink-0 text-muted-foreground">{meta.ext}</span>
      </Line>
      <Line icon={Package}>
        <span className="min-w-0 flex-1 truncate">{options.isProject ? t`Everything in the project` : on.length > 0 ? on.join(", ") : t`Text and images`}</span>
      </Line>
      {!options.isProject && all.length > 1 && opensIn && (
        <Line icon={Languages}>
          <span className="min-w-0 flex-1 truncate">
            {included.length > 1 ? t`Opens in ${getDisplayName(opensIn)} · ${included.length} languages` : t`Only ${getDisplayName(opensIn)}`}
          </span>
        </Line>
      )}
    </ul>
  )
}
