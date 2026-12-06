import { Plural, Trans } from "@lingui/react/macro"
import { ChevronRight, Info } from "lucide-react"
import type { AdtImportNotKeptReason, AdtImportNotKeptString } from "@adt/types"

const REASON_ORDER: AdtImportNotKeptReason[] = ["quiz-extra-text", "easy-read-not-supported", "not-in-book"]

function ReasonTitle({ reason }: { reason: AdtImportNotKeptReason }) {
  if (reason === "quiz-extra-text") return <Trans>Extra text on quiz pages</Trans>
  if (reason === "easy-read-not-supported") return <Trans>Easy Read for text that Studio has no Easy Read for</Trans>
  return <Trans>Text that no page, quiz or glossary uses</Trans>
}

/**
 * Strings in the archive the import will not keep (SPEC-0031 D3). The import
 * never stops for them; listing them keeps the loss visible instead of silent.
 */
export function NotKeptNotice({ strings }: { strings: readonly AdtImportNotKeptString[] }) {
  if (strings.length === 0) return null
  const groups = REASON_ORDER
    .map((reason) => ({ reason, items: strings.filter((item) => item.reason === reason) }))
    .filter((group) => group.items.length > 0)
  return (
    <div className="mt-1 flex shrink-0 flex-col gap-2 rounded-lg bg-amber-500/10 px-3.5 py-3">
      <p className="flex items-start gap-2.5 text-sm font-semibold text-foreground">
        <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>
          <Trans>Not kept:</Trans>{" "}
          <Plural value={strings.length} one="# text" other="# texts" />
        </span>
      </p>
      <p className="text-[12.5px] leading-relaxed text-foreground/80 text-pretty">
        <Trans>Studio has no place for these, so the next export leaves them out. The import still goes ahead.</Trans>
      </p>
      <details className="group text-[12.5px]">
        <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-foreground/90 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
          <ChevronRight aria-hidden="true" className="size-3.5 transition-transform group-open:rotate-90 motion-reduce:transition-none" />
          <Trans>Show the list</Trans>
        </summary>
        <div className="mt-2 flex flex-col gap-2.5">
          {groups.map((group) => (
            <div key={group.reason} className="flex flex-col gap-1">
              <p className="font-medium text-foreground"><ReasonTitle reason={group.reason} /></p>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => (
                  <li key={item.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <code className="break-all font-mono text-[11.5px] text-foreground">{item.id}</code>
                    <span className="text-[11.5px] text-foreground/70">{item.languages.join(", ")}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
    </div>
  )
}
