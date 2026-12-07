import type { SetupBookFactId, SetupFact, SetupRecommendation } from "@adt/types"
import { askedFacts, factsThatMatter, settingsFor, type FactAnswers } from "../../engine/answers"

/**
 * Check as small screens, one decision each: the kind of book, its language, how the pages look,
 * whether facing pages are joined (fixed once the book is made), the pages to import, the activities (school books, or when the engine asks about exercises or labelled
 * pictures) and the name. Everything here is worked out from the engine's answer and the current
 * answers, so the screens follow the user's picks (another kind of book can bring Activities in).
 */
const SCREEN_IDS = ["kind", "language", "look", "spreads", "pages", "activities", "name"] as const
export type ScreenId = (typeof SCREEN_IDS)[number]

const ACTIVITY_FACTS: SetupBookFactId[] = ["exercises", "diagrams"]

const askedIds = (rec: SetupRecommendation) => new Set(askedFacts(rec).map((f) => f.id))

/** The facts the Activities screen shows: the ones the engine asks about, or that change a setting for these answers. */
export function activityFacts(rec: SetupRecommendation, answers: FactAnswers): SetupBookFactId[] {
  const asked = askedIds(rec)
  const matters = new Set(factsThatMatter(rec, answers))
  return ACTIVITY_FACTS.filter((id) => asked.has(id) || matters.has(id))
}

/** Activities is shown for school books, or when the engine asks about exercises or labelled pictures. */
function activitiesApply(rec: SetupRecommendation, answers: FactAnswers): boolean {
  const asked = askedIds(rec)
  const school = settingsFor(rec, answers).preset?.value === "textbook"
  return (school || ACTIVITY_FACTS.some((id) => asked.has(id))) && activityFacts(rec, answers).length > 0
}

/** The screens of Check for these answers, in order. Every one is shown, except Activities when it doesn't apply. */
export function checkScreens(rec: SetupRecommendation, answers: FactAnswers): ScreenId[] {
  return SCREEN_IDS.filter((id) => id !== "activities" || activitiesApply(rec, answers))
}

/**
 * The facts a screen decides. Kind: the genre. Look: where the words sit, when it's asked or
 * changes the layout (otherwise the screen picks the layout itself). Activities: see `activityFacts`.
 */
export function screenFacts(rec: SetupRecommendation, answers: FactAnswers, screen: ScreenId): SetupFact[] {
  const fact = (id: SetupBookFactId) => rec.facts.find((f) => f.id === id)
  const ids: SetupBookFactId[] =
    screen === "kind"
      ? ["genre"]
      : screen === "look"
        ? askedIds(rec).has("composition") || factsThatMatter(rec, answers).includes("composition")
          ? ["composition"]
          : []
        : screen === "activities"
          ? activityFacts(rec, answers)
          : []
  return ids.map(fact).filter((f): f is SetupFact => !!f)
}

/**
 * What the Activities screen asks: its facts, and for a school book (the only kind split into parts)
 * how each page is split. With more than one question they're `stacked`: the screen's name is its
 * title, the assistant speaks once under it, and each question is a sub-heading.
 */
export function activitiesQuestions(rec: SetupRecommendation, answers: FactAnswers): { facts: SetupFact[]; sectioning: boolean; stacked: boolean } {
  const facts = screenFacts(rec, answers, "activities")
  const sectioning = settingsFor(rec, answers).preset?.value === "textbook"
  return { facts, sectioning, stacked: facts.length + (sectioning ? 1 : 0) > 1 }
}

/** Sure: the engine asked nothing on this screen, so it opens on its pick with "Looks right". */
export function screenSure(rec: SetupRecommendation, answers: FactAnswers, screen: ScreenId): boolean {
  return !screenFacts(rec, answers, screen).some((f) => f.ask)
}

/** The screen a fact is decided on. */
export function screenOf(fact: SetupBookFactId): ScreenId {
  return fact === "genre" ? "kind" : fact === "composition" ? "look" : "activities"
}

/** From this many pages a book is large: the Pages screen suggests trying a few pages first. */
export const LARGE_BOOK = 50

/** The book's language from the engine: what the AI saw on the pages, else what the PDF's text or tag says. Null when nothing tells. */
export function bookLanguage(rec: SetupRecommendation): string | null {
  return rec.language ? rec.language.code : rec.measured.language
}

/**
 * The variety found in the book ("es-UY") when it's safe to set it as the book's language without
 * the user picking it: it carries a region, and two separate signals agree on the language (the
 * AI's reading and the PDF's own text or tag; or the PDF's text and its tag). The same language in
 * another variety is never translated, but a wrong language would be, so one signal isn't enough.
 */
export function confirmedVariety(rec: SetupRecommendation): string | null {
  const found = rec.language?.code
  if (!found || !found.includes("-")) return null
  const base = (code: string | null | undefined) => (code ? code.toLowerCase().split(/[-_]/)[0] : null)
  if (rec.language?.source === "ai") return base(rec.measured.language) === base(found) ? found : null
  if (rec.language?.source === "text") return found
  return null
}

/** Where the user is in Check: the screen on view, the ones passed, and where Continue goes after an Edit from the summary. */
export type CheckState = { at: ScreenId; done: ScreenId[]; back: ScreenId | null }

export const CHECK_START: CheckState = { at: "kind", done: [], back: null }

export type CheckAction = { type: "next" } | { type: "back" } | { type: "go"; to: ScreenId; edit?: boolean } | { type: "end" }

/** The screen on view, kept on the list: one that stopped applying gives way to the next that does. */
export function shownScreen(state: CheckState, screens: ScreenId[]): ScreenId {
  if (screens.includes(state.at)) return state.at
  const from = SCREEN_IDS.indexOf(state.at)
  return screens.find((s) => SCREEN_IDS.indexOf(s) > from) ?? screens[screens.length - 1]!
}

const add = (done: ScreenId[], ...ids: ScreenId[]) => [...new Set([...done, ...ids])]

/**
 * Moving through Check. Next passes the screen (back to the summary after an Edit from it); Back
 * goes one screen back; Go opens a passed screen (from the list), any screen from the summary's
 * Edit, or the last screen once every one before it is passed; End takes the guesses for the rest and opens the last screen.
 */
export function moveCheck(state: CheckState, action: CheckAction, screens: ScreenId[]): CheckState {
  const at = shownScreen(state, screens)
  const i = screens.indexOf(at)
  const last = screens[screens.length - 1]!
  switch (action.type) {
    case "next": {
      const done = add(state.done, at)
      if (state.back && state.back !== at) {
        // Back to the summary, unless an answer brought in a screen not seen yet (a school book's
        // Activities, after the kind of book changed): that one first, then the summary.
        const unseen = screens.find((s) => s !== last && !done.includes(s))
        return unseen ? { at: unseen, done, back: state.back } : { at: state.back, done, back: null }
      }
      return { at: screens[i + 1] ?? at, done, back: null }
    }
    case "back":
      return { ...state, at: screens[Math.max(0, i - 1)]!, back: null }
    case "go":
      // An Edit from the summary opens any screen on it, even one that came in after it was passed.
      const editable = action.edit && screens.includes(action.to)
      if (!editable && action.to !== at && !state.done.includes(action.to) && !(action.to === last && screens.every((s) => s === last || state.done.includes(s)))) return state
      return { ...state, at: action.to, back: action.edit ? at : null }
    case "end":
      return { at: last, done: add(state.done, ...screens.filter((s) => s !== last)), back: null }
  }
}

/**
 * What Check's bottom bar does on this screen, in the order the rules win:
 * - `open`: Set up book was pressed; the summary's button opens the book.
 * - `variety` / `variety-back`: the book's language needs its variety picked first (on Language:
 *   the button takes focus there; on the summary: back to Language). This comes before the layout.
 * - `layout` / `layout-back`: the Look chat's layout isn't confirmed yet (on Look: into the chat; on
 *   the summary: back to Look).
 * - `create`: the summary's Set up book.
 * - `return`: back to the summary after an Edit from it.
 * - `sure` ("Looks right") or `go` ("Continue").
 */
export type BarMode = "open" | "variety" | "variety-back" | "layout" | "layout-back" | "create" | "return" | "sure" | "go"

export function barMode(s: { at: ScreenId; noVariety: boolean; noLayout: boolean; returning: boolean; sure: boolean; ended: boolean }): BarMode {
  const last = s.at === "name"
  if (last && s.ended) return "open"
  if (s.noVariety && (s.at === "language" || last)) return last ? "variety-back" : "variety"
  if (s.noLayout && (s.at === "look" || last)) return last ? "layout-back" : "layout"
  if (last) return "create"
  if (s.returning) return "return"
  return s.sure ? "sure" : "go"
}

/** Whether the bar's button leads to a pick that's missing instead of going on. */
export const barLeads = (mode: BarMode) => mode === "variety" || mode === "variety-back" || mode === "layout" || mode === "layout-back"
