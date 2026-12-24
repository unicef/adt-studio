import { useMemo } from "react"
import { useLingui } from "@lingui/react/macro"
import type { CatalogCategory } from "@/components/pipeline/stages/languages/lib/catalog-entries"
import { ChoicePicker, type Choice } from "./ChoicePicker"

const TYPES = ["text", "captions", "answers", "glossary", "easy-read"] as const

/**
 * develop's text-type filter (Text, Captions, Answers, Glossary, Easy Read) for Languages and Read aloud: a picker,
 * because the header's one row has no room for five more chips. It only offers the types the book has.
 */
export function TextTypePicker({ rows, value, onChange }: { rows: readonly { category: CatalogCategory }[]; value: CatalogCategory; onChange: (next: CatalogCategory) => void }) {
  const { t, i18n } = useLingui()
  const choices = useMemo(() => {
    const names: Record<(typeof TYPES)[number], string> = {
      text: t`Text`,
      captions: t`Image descriptions`,
      answers: t`Answers`,
      glossary: t`Glossary`,
      "easy-read": t`Easy Read`,
    }
    const found = TYPES.flatMap((type): Choice<CatalogCategory>[] => {
      const count = rows.filter((row) => row.category === type).length
      return count > 0 || type === value ? [{ value: type, name: names[type], count: count.toLocaleString(i18n.locale) }] : []
    })
    return found.length > 1 || value !== "all" ? [{ value: "all" as const, name: t`All types`, short: t`All`, count: rows.length.toLocaleString(i18n.locale) }, ...found] : []
  }, [rows, value, i18n.locale, t])
  if (choices.length === 0) return null
  return <ChoicePicker choices={choices} value={value} ariaLabel={t`Show text type`} onChange={onChange} />
}
