import { useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { Check, ChevronsUpDown, Search } from "lucide-react"
import { googleFontsCss2Url, isSafeGoogleFontFamily } from "@adt/types"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useGoogleFontsCatalog } from "@/hooks/use-book-fonts"
import { cn } from "@/lib/utils"
import { POPULAR_GOOGLE_FONTS } from "../../storyboard/popular-google-fonts"
import type { ReaderUiDraft } from "../hooks/use-reader-ui-draft"

const MAX_LISTED = 40

function fontFamilyCss(family: string): string {
  // eslint-disable-next-line lingui/no-unlocalized-strings -- CSS font stack, not UI copy
  return `'${family}', system-ui, sans-serif`
}

function FontOption({ label, family, selected, onSelect }: { label: string; family?: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      className={cn("flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-accent", selected && "bg-purple-50")}
    >
      <span className="w-4 shrink-0">{selected ? <Check className="h-3.5 w-3.5 text-purple-700" /> : null}</span>
      <span className="truncate" style={family ? { fontFamily: fontFamilyCss(family) } : undefined}>{label}</span>
    </button>
  )
}

export function ReaderFontCombobox({ draft }: { draft: ReaderUiDraft }) {
  const { t } = useLingui()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const catalog = useGoogleFontsCatalog(open)
  const current = draft.value.google_font
  const needle = query.trim().toLowerCase()
  const searchable = (catalog.data?.families.map((entry) => entry.family) ?? [...POPULAR_GOOGLE_FONTS]).filter(isSafeGoogleFontFamily)
  const families = (needle ? searchable.filter((family) => family.toLowerCase().includes(needle)) : [...POPULAR_GOOGLE_FONTS]).slice(0, MAX_LISTED)
  const previewUrl = googleFontsCss2Url(open ? [...families, current ?? ""] : [current ?? ""])

  const pick = (family: string | undefined) => {
    draft.setGoogleFont(family)
    setOpen(false)
    setQuery("")
  }

  return (
    <>
      {previewUrl ? <link rel="stylesheet" href={previewUrl} /> : null}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            role="combobox"
            aria-expanded={open}
            aria-label={t`Font`}
            className="flex h-9 w-full items-center gap-2 rounded-md border bg-background px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-ring/40"
          >
            <span className="truncate" style={current ? { fontFamily: fontFamilyCss(current) } : undefined}>
              {current ?? t`System default`}
            </span>
            <ChevronsUpDown className="ml-auto h-3.5 w-3.5 shrink-0 opacity-50" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={4} className="w-[300px] p-0">
          <div className="border-b p-2">
            <Input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && families[0]) pick(families[0])
              }}
              placeholder={t`Search Google Fonts`}
              aria-label={t`Search Google Fonts`}
              prependIcon={<Search className="h-3.5 w-3.5" />}
              className="h-8 text-xs"
            />
          </div>
          <div role="listbox" aria-label={t`Font`} className="max-h-72 overflow-y-auto p-1.5">
            {!needle ? <FontOption label={t`System default`} selected={!current} onSelect={() => pick(undefined)} /> : null}
            {families.map((family) => (
              <FontOption key={family} label={family} family={family} selected={current === family} onSelect={() => pick(family)} />
            ))}
            {families.length === 0 ? <p className="px-2 py-3 text-center text-xs text-muted-foreground">{t`No fonts match “${query}”.`}</p> : null}
          </div>
        </PopoverContent>
      </Popover>
    </>
  )
}
