import type { ReactNode } from "react"
import { useStore } from "@tanstack/react-form"
import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { Lock, TriangleAlert } from "lucide-react"
import type { SetupBookFactId, SetupDecided, SetupRecommendation, SetupSettingId } from "@adt/types"
import { useWizardForm } from "../../../../core/wizardForm"
import { SETTING_NAME, SETTING_VALUE } from "../../../engine/words"
import { plainTitle } from "../../shared/words"
import { LARGE_BOOK, type ScreenId } from "../screens"
import { useBookLanguage } from "./LanguageScreen"
import { orderedRange } from "./pageRange"

/** An icon in front of a detail line, sized and tinted like the text. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- class names
const icon = "mr-1 inline size-3.5 -translate-y-px align-middle"

/**
 * One short line under each choice on the summary: what it means for the finished book. The kind
 * of book: what its settings are made for; Language: translated or kept; the layout: made by the
 * AI or from a template; Facing pages: fixed once set up; Pages: how many; the activities: the
 * settings they turn on.
 */
export function useSummaryDetails(rec: SetupRecommendation, settings: SetupDecided, facts: SetupBookFactId[], pageCount: number): Partial<Record<ScreenId, ReactNode>> {
  const { i18n, t } = useLingui()
  const form = useWizardForm()
  const scope = useStore(form.store, (s) => s.values.scope)
  // The range the book gets (the ends in order), even while From has been typed past To.
  const { start, end } = orderedRange(useStore(form.store, (s) => s.values.startPage), useStore(form.store, (s) => s.values.endPage), pageCount)
  const { found, changed } = useBookLanguage(rec)
  const value = (id: SetupSettingId) => settings[id]?.value
  const means = (id: SetupSettingId) => {
    const words = SETTING_VALUE[id]?.[String(value(id))]?.means
    return words ? i18n._(words) : null
  }
  // "Interactive activities: On" — the setting an answer turns on or off, by its name.
  const named = (id: SetupSettingId) => {
    const label = i18n._(SETTING_NAME[id])
    const words = plainTitle(id, value(id))
    const said = words ? i18n._(words) : String(value(id) ?? "")
    return t`${label}: ${said}`
  }
  const count = Math.max(0, end - start + 1)
  const ranged = scope === "range" && (start > 1 || end < pageCount)

  return {
    kind: means("preset"),
    language: changed ? (
      <Trans>Your pick. The text is translated into it.</Trans>
    ) : found ? (
      <Trans>Sets the spelling and the voices. The book isn&apos;t translated.</Trans>
    ) : (
      <Trans>I couldn&apos;t tell from the PDF. It&apos;s found when the pages are read.</Trans>
    ),
    // What the layout does; whether the AI makes it is in its tag ("Template" / "Made with AI").
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a setting id
    look: means("renderStrategy"),
    spreads: (
      <>
        <Lock aria-hidden className={icon} />
        <Trans>Fixed once the book is set up.</Trans>
      </>
    ),
    pages:
      scope === "split" ? (
        <Trans>The parts are converted after the book is created.</Trans>
      ) : ranged ? (
        <Plural value={count} one="# page" other="# pages" />
      ) : pageCount > LARGE_BOOK ? (
        // A big book set up whole: the warning the Pages screen gives, for the fast way past it (Looks right, Skip to the end).
        <>
          <TriangleAlert aria-hidden className={`${icon} text-amber-500`} />
          <Trans>All {pageCount} pages are converted. That takes a while and uses more of your AI credit.</Trans>
        </>
      ) : (
        <Trans>Every page is converted.</Trans>
      ),
    // eslint-disable-next-line lingui/no-unlocalized-strings -- fact and setting ids, and the separator also used for the values
    activities: [facts.includes("exercises") ? named("activitiesGenerator") : null, facts.includes("diagrams") ? named("figureExtraction") : null, value("preset") === "textbook" ? named("sectioningMode") : null].filter(Boolean).join(" · "),
  }
}
