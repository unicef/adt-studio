import { describe, expect, it, vi } from "vitest"
import type { SetupRecommendation } from "@adt/types"
import askKind from "../../engine/fixtures/asks-kind.json"
import spread from "../../engine/fixtures/spread-no-questions.json"
import textbook from "../../engine/fixtures/textbook.json"
import twoQuestions from "../../engine/fixtures/two-questions.json"
import { proposedAnswers } from "../../engine/answers"
import { activitiesQuestions, barLeads, barMode, bookLanguage, CHECK_START, checkScreens, moveCheck, screenFacts, screenOf, screenSure, shownScreen, type CheckState, type ScreenId, confirmedVariety } from "./screens"

// The macros aren't compiled under vitest; the preset constants use them.
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))

const as = (json: unknown) => json as SetupRecommendation
const screensOf = (rec: SetupRecommendation) => checkScreens(rec, proposedAnswers(rec))
const ids = (rec: SetupRecommendation, screen: ScreenId) => screenFacts(rec, proposedAnswers(rec), screen).map((f) => f.id)

describe("which screens show", () => {
  it("leaves Activities out for a story the engine is sure of", () => {
    expect(screensOf(as(spread))).toEqual(["kind", "language", "look", "spreads", "pages", "name"])
  })

  it("shows Activities for a school book, with both exercises and labelled pictures", () => {
    expect(screensOf(as(textbook))).toEqual(["kind", "language", "look", "spreads", "pages", "activities", "name"])
    expect(ids(as(textbook), "activities")).toEqual(["exercises", "diagrams"])
  })

  it("shows Activities when the engine asks about labelled pictures, with only that item", () => {
    expect(screensOf(as(twoQuestions))).toContain("activities")
    expect(ids(as(twoQuestions), "activities")).toEqual(["diagrams"])
  })

  it("follows the answers: calling the book a school book brings Activities in", () => {
    const rec = as(askKind)
    expect(checkScreens(rec, proposedAnswers(rec))).not.toContain("activities")
    expect(checkScreens(rec, { ...proposedAnswers(rec), genre: "textbook" })).toContain("activities")
  })

  it("picks the layout itself on Look when where the words sit doesn't change it", () => {
    expect(ids(as(textbook), "look")).toEqual([])
    expect(ids(as(spread), "look")).toEqual(["composition"])
  })
})

describe("sure vs asked", () => {
  it("is sure on every screen when nothing is asked", () => {
    const rec = as(spread)
    for (const s of screensOf(rec)) expect(screenSure(rec, proposedAnswers(rec), s)).toBe(true)
  })

  it("asks on the screens of the asked facts only", () => {
    const rec = as(twoQuestions)
    const sure = Object.fromEntries(screensOf(rec).map((s) => [s, screenSure(rec, proposedAnswers(rec), s)]))
    expect(sure).toEqual({ kind: true, language: true, look: false, spreads: true, pages: true, activities: false, name: true })
    expect(screenSure(as(askKind), proposedAnswers(as(askKind)), "kind")).toBe(false)
  })

  it("maps each fact to its screen", () => {
    expect([screenOf("genre"), screenOf("composition"), screenOf("exercises"), screenOf("diagrams")]).toEqual(["kind", "look", "activities", "activities"])
  })
})

describe("moving through Check", () => {
  const screens: ScreenId[] = ["kind", "look", "pages", "activities", "name"]
  const run = (actions: Parameters<typeof moveCheck>[1][], from: CheckState = CHECK_START) => actions.reduce((s, a) => moveCheck(s, a, screens), from)

  it("goes forward and back, marking the screens passed", () => {
    const s = run([{ type: "next" }, { type: "next" }, { type: "back" }])
    expect(s.at).toBe("look")
    expect(s.done).toEqual(["kind", "look"])
  })

  it("skips to the end with every screen before it passed", () => {
    const s = run([{ type: "end" }])
    expect(s.at).toBe("name")
    expect(s.done).toEqual(["kind", "look", "pages", "activities"])
  })

  it("only opens screens already passed", () => {
    expect(run([{ type: "go", to: "pages" }]).at).toBe("kind")
    expect(run([{ type: "next" }, { type: "next" }, { type: "go", to: "kind" }]).at).toBe("kind")
  })

  it("opens the summary once every screen before it is passed", () => {
    // Back from the summary to a screen, then the summary again (the stepper's Set up dot, Choose a new name).
    const s = run([{ type: "end" }, { type: "go", to: "pages" }])
    expect(s.at).toBe("pages")
    expect(run([{ type: "go", to: "name" }], s).at).toBe("name")
    // Not before: a screen still to see.
    expect(run([{ type: "next" }, { type: "go", to: "name" }]).at).toBe("look")
  })

  it("comes back to the summary after an Edit from it", () => {
    const s = run([{ type: "end" }, { type: "go", to: "look", edit: true }])
    expect(s.at).toBe("look")
    expect(run([{ type: "next" }], s).at).toBe("name")
  })

  it("an Edit from the summary opens a screen that came in after the rest were passed", () => {
    // The kind of book changed to a school book: Activities is new, so it was never passed.
    const before: ScreenId[] = ["kind", "look", "pages", "name"]
    const atEnd = moveCheck(CHECK_START, { type: "end" }, before)
    const s = moveCheck(atEnd, { type: "go", to: "activities", edit: true }, screens)
    expect(s.at).toBe("activities")
    expect(moveCheck(s, { type: "next" }, screens).at).toBe("name")
  })

  it("on the way back to the summary, stops first at a screen not seen yet", () => {
    const before: ScreenId[] = ["kind", "look", "pages", "name"]
    const editKind = moveCheck(moveCheck(CHECK_START, { type: "end" }, before), { type: "go", to: "kind", edit: true }, before)
    // The answer on Kind brings in Activities.
    const s = moveCheck(editKind, { type: "next" }, screens)
    expect(s.at).toBe("activities")
    expect(moveCheck(s, { type: "next" }, screens).at).toBe("name")
  })

  it("moves off a screen that stopped applying", () => {
    expect(shownScreen({ ...CHECK_START, at: "activities" }, ["kind", "look", "pages", "name"])).toBe("name")
  })
})

describe("book language", () => {
  it("takes the engine's language, else what the PDF says", () => {
    expect(bookLanguage({ ...as(spread), language: { code: "sq", source: "ai" } })).toBe("sq")
    expect(bookLanguage({ ...as(spread), language: { code: null, source: null } })).toBeNull()
    expect(bookLanguage({ ...as(spread), language: undefined, measured: { ...as(spread).measured, language: "pt" } })).toBe("pt")
  })
})

describe("the found variety", () => {
  const withLang = (code: string | null, source: "ai" | "text" | "pdf-tag" | null, measured: string | null) =>
    ({ ...(textbook as unknown as SetupRecommendation), language: { code, source }, measured: { ...(textbook as unknown as SetupRecommendation).measured, language: measured } }) as SetupRecommendation

  it("goes with the book when the reading and the PDF agree on the language", () => {
    expect(confirmedVariety(withLang("es-UY", "ai", "es"))).toBe("es-UY")
    expect(confirmedVariety(withLang("pt-BR", "ai", "pt-BR"))).toBe("pt-BR")
    expect(confirmedVariety(withLang("es-UY", "text", "es-UY"))).toBe("es-UY")
  })

  it("stays out when only one signal says so, or there's no variety", () => {
    expect(confirmedVariety(withLang("es-UY", "ai", "en-US"))).toBeNull()
    expect(confirmedVariety(withLang("es-UY", "ai", null))).toBeNull()
    expect(confirmedVariety(withLang("en-US", "pdf-tag", "en-US"))).toBeNull()
    expect(confirmedVariety(withLang("es", "ai", "es"))).toBeNull()
  })
})

describe("what Activities asks", () => {
  const ask = (rec: SetupRecommendation) => activitiesQuestions(rec, proposedAnswers(rec))
  it("stacks a school book's one fact with how each page is split", () => {
    // Only the exercises question left on the screen (no labelled-pictures fact in this reading).
    const rec = as({ ...textbook, facts: textbook.facts.filter((f) => f.id !== "diagrams") })
    const q = activitiesQuestions(rec, proposedAnswers(as(textbook)))
    expect(q.facts.map((f) => f.id)).toEqual(["exercises"])
    expect(q.sectioning).toBe(true)
    expect(q.stacked).toBe(true)
  })
  it("stacks a school book's two facts and its split question", () => {
    expect(ask(as(textbook))).toMatchObject({ sectioning: true, stacked: true })
  })
  it("doesn't stack a story asked only about labelled pictures", () => {
    const q = ask(as(twoQuestions))
    expect(q.facts.map((f) => f.id)).toEqual(["diagrams"])
    expect(q.sectioning).toBe(false)
    expect(q.stacked).toBe(false)
  })
})

describe("Check's bottom bar", () => {
  const base = { at: "kind" as ScreenId, noVariety: false, noLayout: false, returning: false, sure: false, ended: false }
  const mode = (s: Partial<typeof base>) => barMode({ ...base, ...s })
  it("goes on: Looks right when the engine is sure, else Continue", () => {
    expect(mode({ sure: true })).toBe("sure")
    expect(mode({})).toBe("go")
  })
  it("goes back to the summary after an Edit from it, sure or not", () => {
    expect(mode({ returning: true, sure: true })).toBe("return")
    expect(mode({ returning: true })).toBe("return")
  })
  it("sets up the book on the summary, even when returning there", () => {
    expect(mode({ at: "name", sure: true })).toBe("create")
    expect(mode({ at: "name", returning: true })).toBe("create")
  })
  it("opens the book once Set up book was pressed, before any missing pick", () => {
    expect(mode({ at: "name", ended: true, noVariety: true, noLayout: true })).toBe("open")
    expect(mode({ at: "look", ended: true, noLayout: true })).toBe("layout")
  })
  it("asks for the variety on Language and the summary only, before the layout", () => {
    expect(mode({ at: "language", noVariety: true, noLayout: true })).toBe("variety")
    expect(mode({ at: "name", noVariety: true, noLayout: true })).toBe("variety-back")
    expect(mode({ at: "look", noVariety: true, noLayout: true })).toBe("layout")
    expect(mode({ at: "kind", noVariety: true, sure: true })).toBe("sure")
  })
  it("asks for the layout on Look and the summary only", () => {
    expect(mode({ at: "look", noLayout: true, sure: true })).toBe("layout")
    expect(mode({ at: "name", noLayout: true })).toBe("layout-back")
    expect(mode({ at: "language", noLayout: true, returning: true })).toBe("return")
  })
  it("leads only while a pick is missing", () => {
    expect((["variety", "variety-back", "layout", "layout-back"] as const).every(barLeads)).toBe(true)
    expect((["open", "create", "return", "sure", "go"] as const).some(barLeads)).toBe(false)
  })
})
