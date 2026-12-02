import { useStore } from "@tanstack/react-form"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import type { SetupRecommendation } from "@adt/types"
import { languageName } from "../shared/languageName"
import { useWizardForm } from "../../../core/wizardForm"
import type { Derived } from "../shared/useAnswers"
import { plainTitle } from "../shared/words"
import { FACT_SHORT, SETTING_TERM } from "../../engine/words"
import { activityFacts, bookLanguage, type ScreenId } from "./screens"
import { orderedRange } from "./screens/pageRange"

/** What each screen settled, in a few words, for the list of screens and the summary. */
export function useScreenValues(rec: SetupRecommendation | null, derived: Derived | null, pageCount: number): Record<ScreenId, string> | null {
  const { t, i18n } = useLingui()
  const form = useWizardForm()
  const scope = useStore(form.store, (s) => s.values.scope)
  // The range the book gets (the ends in order), even while From has been typed past To.
  const { start, end } = orderedRange(useStore(form.store, (s) => s.values.startPage), useStore(form.store, (s) => s.values.endPage), pageCount)
  const editing = useStore(form.store, (s) => s.values.editingLanguage).trim()
  if (!rec || !derived) return null
  const plain = (id: Parameters<typeof plainTitle>[0]) => {
    const words = plainTitle(id, derived.effective[id]?.value)
    const name = words ? i18n._(words) : String(derived.effective[id]?.value ?? "")
    // The industry term after the plain name ("Two facing pages joined (Spread)"), so publishers recognise it.
    const term = SETTING_TERM[id]?.[String(derived.effective[id]?.value)]
    return term ? t`${name} (${i18n._(term)})` : name
  }
  const pages = scope === "split" ? t`Split into parts` : scope === "range" && (start > 1 || end < pageCount) ? start === end ? t`Page ${start}` : t`Pages ${start}–${end}` : plural(pageCount, { one: "The only page", other: "All # pages" })
  const facts = activityFacts(rec, derived.current)
  // The person's own answers ("Yes, a few"), named only when the screen asked both questions.
  const answer = (id: "exercises" | "diagrams", label: string) => {
    const value = derived.current[id]
    const short = value ? FACT_SHORT[id][value] : undefined
    const said = short ? i18n._(short) : ""
    return facts.length > 1 ? t`${label}: ${said}` : said
  }
  const activities = [
    facts.includes("exercises") ? answer("exercises", t`Exercises`) : null,
    facts.includes("diagrams") ? answer("diagrams", t`Maps and diagrams`) : null,
  ]
    .filter(Boolean)
    .join(" · ")
  const found = bookLanguage(rec)
  const language = editing ? languageName(editing, i18n.locale, true) : found ? languageName(found, i18n.locale, true) : t`The book's own`
  // The kind as the Kind screen names it ("A story"), the answer picked there; the preset's own name only without one.
  const genre = derived.current.genre
  const kindWords = genre ? FACT_SHORT.genre[String(genre)] : undefined
  const kind = kindWords ? i18n._(kindWords) : plain("preset")
  // eslint-disable-next-line lingui/no-unlocalized-strings -- setting ids
  return { kind, language, look: plain("renderStrategy"), spreads: plain("pageGrouping"), pages, activities, name: "" }
}
