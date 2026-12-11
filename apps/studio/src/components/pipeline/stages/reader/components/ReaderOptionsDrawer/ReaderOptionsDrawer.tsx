import { useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { ArrowLeft, ChevronRight, Search, X } from "lucide-react"
import type { ReaderColorMode, ReaderUiDraft } from "../../hooks/use-reader-ui-draft"
import { matchesSearch } from "../../lib/search"
import { useInspectorFields } from "../inspector-fields"
import { OptionsPageContent, useOptionsPages, type OptionsPageId } from "./options-pages"
import { SearchResults } from "./SearchResults"

interface ReaderOptionsDrawerProps {
  draft: ReaderUiDraft
  colorMode: ReaderColorMode
  onColorModeChange: (mode: ReaderColorMode) => void
  onClose: () => void
}

const iconButton = "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"

export function ReaderOptionsDrawer({ draft, colorMode, onColorModeChange: setColorMode, onClose }: ReaderOptionsDrawerProps) {
  const { t } = useLingui()
  const [pageId, setPageId] = useState<OptionsPageId | null>(null)
  const [query, setQuery] = useState("")
  const pages = useOptionsPages()
  const fields = useInspectorFields(draft)
  const page = pages.find((entry) => entry.id === pageId)
  const searching = !page && query.trim() !== ""
  const matches = searching ? fields.filter((field) => matchesSearch(field.searchText, query)) : []

  return (
    <aside aria-label={t`Reader options`} className="flex h-full w-[360px] max-w-[90vw] shrink-0 flex-col border-l bg-background shadow-xl">
      <div className="flex items-center gap-2 border-b px-3 py-2.5">
        {page ? (
          <button type="button" onClick={() => setPageId(null)} aria-label={t`Back to all options`} className={iconButton}>
            <ArrowLeft className="h-4 w-4" />
          </button>
        ) : null}
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">{page ? page.title : <Trans>Reader options</Trans>}</h2>
        <button type="button" onClick={onClose} aria-label={t`Close options`} className={iconButton}>
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {page ? (
          <div className="flex flex-col gap-3 p-4">
            <p className="text-xs text-muted-foreground">{page.description}</p>
            <OptionsPageContent page={page.id} draft={draft} colorMode={colorMode} onColorModeChange={setColorMode} />
          </div>
        ) : (
          <>
            <div className="relative mx-3 mt-3">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQuery("")
                }}
                placeholder={t`Search settings, e.g. background`}
                aria-label={t`Search settings`}
                className="h-8 w-full rounded-md border bg-transparent pl-8 pr-2 text-xs outline-none focus:ring-2 focus:ring-ring/40"
              />
            </div>
            {searching ? (
              <SearchResults draft={draft} fields={matches} query={query.trim()} colorMode={colorMode} onColorModeChange={setColorMode} />
            ) : (
              <ul className="flex flex-col p-2">
                {pages.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      onClick={() => setPageId(entry.id)}
                      className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left hover:bg-muted/60"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-purple-50 text-purple-700">{entry.icon}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{entry.title}</span>
                        <span className="block text-xs text-muted-foreground">{entry.description}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </aside>
  )
}
