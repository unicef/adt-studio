// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { StageReview } from "../review/useStageReview"
import type { BookPageDef, BookPageGroup, PageItem } from "./BookPageScreen"
import type { BuiltPageProps } from "./BuiltPage"

const state = vi.hoisted(() => ({ built: null as unknown, run: null as unknown, outcome: null as unknown }))
vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }), plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)) }))
vi.mock("@lingui/react/macro", () => ({
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLingui: () => ({ i18n: { locale: "en" }, t: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (values[index] ?? ""), "") }),
}))
vi.mock("./BuiltPage", () => ({ BuiltPage: (props: unknown) => { state.built = props; return null } }))
vi.mock("./PageWordList", () => ({
  PageWordList: ({ pages, active, onGo }: { pages: { key: string; title: string }[]; active: string; onGo: (key: string) => void }) => (
    <nav>{pages.map((page) => <button key={page.key} aria-current={page.key === active} onClick={() => onGo(page.key)}>{page.title}</button>)}</nav>
  ),
}))
vi.mock("../pagebypage/OneRowShell", () => ({ OneRowShell: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock("../pagebypage/pageLink", () => ({ usePageLink: () => {} }))
vi.mock("../pagebypage/useRoomy", () => ({ useRoomy: () => true }))
vi.mock("@/components/app/screens/pipeline/shared/workspacePrefs", () => ({ useDockMinimized: () => [false] }))
vi.mock("@/components/app/screens/pipeline/runs/useRunActivity", () => ({ useStageActivity: () => ({ isActive: false }) }))
vi.mock("@/hooks/use-outputs", () => ({ useOutputSummary: () => ({ isSuccess: false }) }))
vi.mock("@/components/app/screens/pipeline/outcome/useStageOutcome", () => ({ useStageOutcome: () => ({ outcome: state.outcome }) }))
const { BookPageScreen } = await import("./BookPageScreen")

beforeEach(() => {
  vi.stubGlobal("CSS", { escape: (value: string) => value })
  localStorage.clear()
  state.outcome = null
  Element.prototype.scrollIntoView = () => {}
})
afterEach(cleanup)

const item = (key: string, need = false): PageItem => ({ key, placeId: key, need: need ? { text: `words of ${key}`, mark: { kind: "check", words: "English changed" } } : null })
const page = (n: number, items: PageItem[]): BookPageGroup => ({ key: `pg${n}`, page: { pageId: `pg${n}`, pageNumber: n } as BookPageGroup["page"], title: `Page ${n}`, sub: "", short: String(n), marks: [], items })
const all = [page(1, [item("a"), item("b")]), page(2, [item("c"), item("d", true), item("e", true)]), page(3, [item("f", true)])]
const review = (more: { plan?: { keep: unknown[] } & object } & object = {}) => ({ ready: true, plan: { update: [{}, {}], keep: [], replace: [] }, updates: 2, keeps: more.plan?.keep.length ?? 0, done: null, updating: false, disabled: false, run: vi.fn(), writing: 0, error: null, ...more }) as unknown as StageReview

const def = (more: Partial<BookPageDef<string>> = {}): BookPageDef<string> => ({
  stage: "translate", header: {} as never, groups: all, needs: all, summary: null, listLabel: "Pages", scope: "fr", onShowAll: vi.fn(), review: review(), empty: "Nothing matches", noPage: null,
  copy: { title: "3 texts need you", updating: (count) => `Translating ${count}`, updated: (count) => `${count} done`, replaceTitle: () => "Replace your edit with a new translation?", again: "Translate again" },
  renderItem: (key, selected, select) => <button key={key} data-text-row={key} aria-pressed={selected} onClick={() => select(key)}>{`row ${key}`}</button>,
  ...more,
})
const show = (more?: Partial<BookPageDef<string>>) => {
  const ui = (now?: Partial<BookPageDef<string>>) => <BookPageScreen stepProps={{ label: "book", plugin: { slug: "translate" }, pages: [] } as never} def={def(now)} />
  const view = render(ui(more))
  return (now?: Partial<BookPageDef<string>>) => view.rerender(ui(now))
}
const built = () => state.built as BuiltPageProps
const selected = () => screen.queryByRole("button", { pressed: true })?.textContent
const need = (name: RegExp) => within(screen.getByRole("region", { name: "What needs you" })).getByRole("button", { name })

it("starts on the first text that needs the person, framed on the page", () => {
  show()
  expect(selected()).toBe("row d")
  expect([...built().tones]).toEqual([["d", "selected"], ["e", "attention"]])
})

it("picks the same text from the list, the page and the texts", () => {
  show()
  fireEvent.click(need(/words of f/))
  expect([built().page.pageId, built().selectedId, selected()]).toEqual(["pg3", "f", "row f"])
  fireEvent.click(screen.getByRole("button", { name: "Page 1" }))
  expect([built().page.pageId, built().selectedId]).toEqual(["pg1", null])
  fireEvent.click(screen.getByRole("button", { name: "row b" }))
  expect(built().selectedId).toBe("b")
})

it("stays on the page when its last text is settled", () => {
  const update = show()
  const settled = [all[0], page(2, [item("c"), item("d"), item("e")]), all[2]]
  update({ groups: settled, needs: settled })
  expect([built().page.pageId, selected()]).toEqual(["pg2", "row d"])
})

it("clears the search when a text outside it is picked from the list", () => {
  const onShowAll = vi.fn()
  show({ groups: [all[0]], onShowAll })
  fireEvent.click(need(/words of f/))
  expect(onShowAll).toHaveBeenCalled()
})

it("folds the list for this book and step, and remembers it", () => {
  show()
  fireEvent.click(screen.getByRole("button", { name: "3 texts need you" }))
  expect(screen.queryByRole("button", { name: /words of d/ })).toBeNull()
  cleanup()
  show()
  expect(screen.getByRole("button", { name: "3 texts need you" }).getAttribute("aria-expanded")).toBe("false")
})

it("asks before it replaces edits, with the step's own words", () => {
  const run = vi.fn()
  show({ review: review({ plan: { update: [], keep: [{}], replace: [{ identity: { kind: "translation", id: "d" }, manual: true, text: "my words" }] }, updates: 0, run }) })
  expect(screen.getByRole("button", { name: "Keep 1 as is" })).toBeTruthy()
  fireEvent.click(screen.getByRole("button", { name: "Replace edit…" }))
  expect(run).not.toHaveBeenCalled()
  fireEvent.click(within(screen.getByRole("group", { name: /Replace your edit/ })).getByRole("button", { name: "Translate again" }))
  expect(run).toHaveBeenCalledWith("replace")
})

it("doesn't call an older book's texts the person's edits", () => {
  show({ review: review({ plan: { update: [], keep: [], replace: [{ identity: { kind: "translation", id: "d" }, manual: false, text: "older words" }] }, updates: 0 }) })
  fireEvent.click(screen.getByRole("button", { name: "Translate again…" }))
  expect(screen.getByRole("group", { name: "Replace this text?" }).textContent).toContain("This replaces the text below")
})

it("says so when nothing is left", () => {
  show({ groups: [all[0]], needs: [all[0]] })
  expect(screen.getByRole("status").textContent).toBe("Nothing left to check")
})

it("picks the first text that needs the person once the review is in", () => {
  const before = all.map((group) => ({ ...group, items: group.items.map((entry) => ({ ...entry, need: null })) }))
  const update = show({ groups: before, needs: before, review: review({ ready: false }) })
  expect([built().page.pageId, selected()]).toEqual(["pg1", undefined])
  update()
  expect([built().page.pageId, selected()]).toEqual(["pg2", "row d"])
})

it("frames every picture, and can show something else in the page's place", () => {
  const pictures = [{ ...item("a"), badge: { number: 1, decorative: true } }, { ...item("b", true), badge: { number: 2, decorative: false } }]
  const groups = [page(1, pictures)]
  const update = show({ groups, needs: groups })
  expect([...built().tones]).toEqual([["a", "plain"], ["b", "selected"]])
  update({ groups, needs: groups, middle: ({ page: at, key, pick }) => <button onClick={() => pick("pg1", "a")}>{`larger ${at} ${key}`}</button> })
  expect(screen.queryByRole("region", { name: "What needs you" })).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "larger pg1 b" }))
  expect(selected()).toBe("row a")
})

it("doesn't say nothing is left while the last run failed or stopped", () => {
  const settled = { needs: [page(1, [item("a")])], review: review({ plan: { update: [], keep: [], replace: [] }, updates: 0 }) }
  for (const kind of ["partial", "failed", "stopped"]) {
    state.outcome = { kind }
    show(settled)
    expect(screen.queryByText("Nothing left to check"), kind).toBeNull()
    cleanup()
  }
  state.outcome = { kind: "warning" }
  show(settled)
  expect(screen.getByRole("status").textContent).toBe("Nothing left to check")
})
