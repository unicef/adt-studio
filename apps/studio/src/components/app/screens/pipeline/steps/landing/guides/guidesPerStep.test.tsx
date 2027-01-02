// @vitest-environment jsdom
import { i18n } from "@lingui/core"
import { act, cleanup, fireEvent, render, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

/** The start pages' real controls, with the server replaced by these facts. */
const facts = vi.hoisted(() => ({ merged: {} as Record<string, unknown>, done: true, wordTimings: true, keys: 1, part: null as unknown }))
const nothing = vi.hoisted(() => () => {})

vi.mock("@lingui/core/macro", () => {
  const text = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((all, part, index) => all + part + (values[index] ?? ""), "")
  return {
    msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: text(strings, ...values) }),
    t: text,
    plural: (count: number, forms: { one: string; other: string }) => (count === 1 ? forms.one : forms.other).replace("#", String(count)),
    select: (_value: string, forms: { other: string }) => forms.other,
  }
})
vi.mock("@lingui/react/macro", () => {
  const t = (strings: TemplateStringsArray | { message: string }, ...values: unknown[]) => ("message" in strings ? strings.message : strings.reduce((all, part, index) => all + part + (values[index] ?? ""), ""))
  const Plural = ({ value, one, other }: { value: number; one: string; other: string }) => <>{(value === 1 ? one : other).replace("#", String(value))}</>
  return { Plural, Trans: ({ children }: { children: ReactNode }) => <>{children}</>, useLingui: () => ({ t, i18n: { locale: "en", _: (value: { id: string }) => value.id } }) }
})
vi.mock("@tanstack/react-router", async (load) => ({ ...(await load<object>()), Link: ({ children, to: _to, params: _params, ...rest }: { children: ReactNode; to: string; params: unknown }) => <a href="#settings" {...rest}>{children}</a> }))
vi.mock("../StepLandingShell", async () => {
  const { LandingStageContext } = await import("../landingStage")
  const { SettingGuides } = await import("./SettingGuides")
  const { TooltipProvider } = await import("@/components/ui/tooltip")
  return {
    StepLandingShell: ({ stageSlug, children }: { stageSlug: string; children: ReactNode }) => (
      <LandingStageContext.Provider value={stageSlug}>
        <TooltipProvider>
          <SettingGuides off={false}>{children}</SettingGuides>
        </TooltipProvider>
      </LandingStageContext.Provider>
    ),
  }
})
vi.mock("@/hooks/use-stage-status", () => ({ useStageStatus: () => ({ isCompleted: facts.done, isRunning: false, hasError: false }) }))
vi.mock("@/hooks/use-debug", () => ({ useActiveConfig: () => ({ data: facts }), useAccessibilityAssessment: () => ({}) }))
vi.mock("@/hooks/use-book-config", () => ({ useBookConfig: () => ({ data: { config: facts.merged } }) }))
vi.mock("@/hooks/use-persist-config", () => ({ usePersistConfig: () => nothing }))
vi.mock("@/hooks/use-books", () => ({ useBook: () => ({ data: BOOK }), usePackageAdt: () => ({}) }))
const BOOK = vi.hoisted(() => ({ pageCount: 20, languageCode: "en" }))
vi.mock("@/hooks/use-source-pdf-info", () => ({ useSourcePdfInfo: () => ({ data: { pageCount: 20 } }) }))
vi.mock("@/hooks/use-parts", () => ({ usePartInfo: () => ({ data: facts.part }), useSplitStatus: () => ({}) }))
vi.mock("@/hooks/use-pages", () => ({ usePages: () => ({ data: [] }) }))
vi.mock("@/hooks/use-quizzes", () => ({ useQuizzes: () => ({}) }))
vi.mock("@/hooks/use-toc", () => ({ useToc: () => ({}) }))
vi.mock("@/hooks/use-book-tasks", () => ({ useBookTasks: () => ({ isTaskRunning: () => false }) }))
vi.mock("@/hooks/use-fixed-layout", () => ({ useIsFixedLayout: () => false }))
vi.mock("@/hooks/use-connect-provider", () => ({ useConnectProvider: () => nothing }))
vi.mock("@/hooks/use-compose-book-context", () => ({ useComposeBookContext: () => ({ compose: () => "", canAutoFill: false }) }))
vi.mock("@/hooks/use-sectioning-mode-confirmation", () => ({ useSectioningModeConfirmation: () => ({ busy: false, dialog: null, request: nothing }) }))
vi.mock("@/hooks/use-api-key", () => ({
  useApiKey: () => ({ hasApiKey: true, hasAzureKey: facts.keys > 1 }),
  useBookStructuredTextAvailability: () => true,
  useRejectedProvider: () => null,
  useWordHighlightingUnavailable: () => !facts.wordTimings,
}))
vi.mock("@/hooks/use-sign-language-videos", () => ({ useUploadSignLanguageVideo: () => ({}), useAssignSignLanguageVideo: () => ({}), useDeleteSignLanguageVideo: () => ({}) }))
vi.mock("@/components/pipeline/stages/extract/use-extract-rerun", () => ({ useExtractRerun: () => ({}) }))
vi.mock("@/components/pipeline/stages/easy-read/use-run-easy-read", () => ({ useRunEasyRead: () => ({}) }))
vi.mock("@/components/pipeline/components/PrereqGuard", () => ({ PrereqGuard: () => null }))
vi.mock("@/components/pipeline/components/CascadeWarning", () => ({ CascadeWarning: () => null }))
vi.mock("@/components/pipeline/components/FixedLayoutWarning", () => ({ FixedLayoutWarningBanner: () => null, FixedLayoutWarningTitle: () => null, FixedLayoutWarningDescription: () => null, FixedLayoutExtraLanguagesDescription: () => null }))
vi.mock("@/components/pipeline/stages/quizzes/AddQuizDialog", () => ({ AddQuizDialog: () => null }))
vi.mock("@/components/pipeline/stages/glossary/AddGlossaryDialog", () => ({ AddGlossaryDialog: () => null }))
vi.mock("@/components/app/screens/pipeline/runs/ProtectedRunConsent", () => ({ useConsentedQueueRun: () => nothing }))
vi.mock("@/components/app/screens/pipeline/runs/useStageRun", () => ({ useStageRun: () => ({}) }))
vi.mock("@/components/app/screens/pipeline/runs/useStepPrereq", () => ({ useStepPrereq: () => ({}) }))
vi.mock("@/components/app/screens/pipeline/shared/usePipelineNavigation", () => ({ usePipelineNavigation: () => ({}) }))
vi.mock("@/components/app/screens/pipeline/shared/contentFlow", () => ({ useContentFlow: () => ({ unfinished: [] }), useFlowCopy: () => ({}) }))
vi.mock("../book-canvas/useKeptSections", () => ({ useKeptSections: () => ({ pages: [], pageCount: 20, sectionCount: 20 }) }))
vi.mock("../useLandingRunGate", () => ({ useLandingRunGate: () => ({}) }))
vi.mock("../../validation/useValidationRun", () => ({ useValidationRun: () => ({}) }))
vi.mock("../../sign-language/useSignLanguageModel", () => ({ useSignLanguageModel: () => ({ videos: [], sections: [{ sectionId: "s1" }], covered: 0, total: 1, nextMissing: null }) }))
vi.mock("../../sign-language/SignLanguageManage", () => ({ SignLanguageManage: () => null }))
vi.mock("../../sign-language/RemoveAllDialog", () => ({ RemoveAllDialog: () => null }))
vi.mock("../../sign-language/UnassignedPool", () => ({ UnassignedPool: () => null }))
vi.mock("../../sign-language/VideoPlayerDialog", () => ({ VideoPlayerDialog: () => null }))
// The picture side of the page has nothing to do with the guides.
for (const stage of ["Extract", "Sectioning", "Storyboard", "Captions", "Toc", "EasyRead", "SignLanguage", "Quizzes", "Glossary", "Language", "Speech", "Validation"]) vi.doMock(`../nr-canvas/stages/${stage}`, () => ({ [`${stage}NrCanvas`]: () => null }))
vi.mock("../book-canvas/LandingBookCanvas", () => ({ LandingBookCanvas: () => null }))
vi.mock("../../sectioning/SectioningLandingCanvas", () => ({ SectioningLandingCanvas: () => null }))
vi.mock("@/components/app/screens/pipeline/canvas/StoryboardLandingCanvas", () => ({ StoryboardLandingCanvas: () => null }))

type Landing = (props: { bookLabel: string }) => ReactNode
const { LAYOUTS } = await import("@/components/pipeline/stages/storyboard/components/RenderStrategyVisual")
const { AMOUNT_OPTIONS } = await import("@/components/pipeline/stages/glossary/components/AmountRow")
const { listDefaultRenderStrategies } = await import("@/lib/render-strategy")

/** Every start page and the guides it must have: "setting: its choices". */
const PAGES: [string, () => Promise<Landing>, string[]][] = [
  ["Extract", async () => (await import("../ExtractLanding")).ExtractLanding, ["extract-pages: range", "extract-grouping: single, spread", "extract-figures: off, auto, all", "extract-watermarks: on"]],
  ["Sectioning", async () => (await import("../SectioningLanding")).SectioningLanding, ["sectioning-split: dynamic, page", "sectioning-activities: on"]],
  ["Storyboard", async () => (await import("../StoryboardLanding")).StoryboardLanding, [`storyboard-layout: ${LAYOUTS.map((layout) => layout.id).join(", ")}`]],
  ["Image descriptions", async () => (await import("../CaptionsLanding")).CaptionsLanding, ["captions-level: early, middle, advanced", "captions-note: note"]],
  ["Table of contents", async () => (await import("../TocLanding")).TocLanding, ["toc-titles: extract, dynamic"]],
  ["Easy Read", async () => (await import("../EasyReadLanding")).EasyReadLanding, ["easy-read-instructions: change"]],
  ["Sign language", async () => (await import("../SignLanguageLanding")).SignLanguageLanding, ["sign-language-videos: videos"]],
  ["Quizzes", async () => (await import("../QuizzesLanding")).QuizzesLanding, ["quizzes-place: frequency, specific", "quizzes-often: every"]],
  ["Glossary", async () => (await import("../GlossaryLanding")).GlossaryLanding, [`glossary-amount: ${AMOUNT_OPTIONS.map((option) => option.value).join(", ")}`, "glossary-words: word", "glossary-note: note"]],
  ["Languages", async () => (await import("../LanguageLanding")).LanguageLanding, ["translate-languages: added", "translate-numbers: on", "translate-pictures: picked"]],
  ["Read aloud", async () => (await import("../SpeechLanding")).SpeechLanding, ["speech-highlighting: sentence, word"]],
  ["Accessibility check", async () => (await import("../ValidationLanding")).ValidationLanding, ["validation-checks: pictures, contrast, headings, regions, language"]],
]

/** Settings that have no guide yet: the voice provider shows only with several providers set up, and was not drawn. */
const WITHOUT_GUIDE = ["Voice provider"]
/** Cards that only say how things are: nothing to choose, so nothing to guide. */
const ONLY_SAYS = ["Math read aloud"]

const guideWords = () => [...document.querySelectorAll<HTMLElement>("[data-guide-text]")]
const describedBy = (control: Element) => (control.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id.startsWith("guide-"))
const openGuide = () => document.querySelector<HTMLElement>("[data-setting-guide]")

async function open(load: () => Promise<Landing>) {
  const Landing = await load()
  render(<Landing bookLabel="book" />)
  const menu = document.querySelector<HTMLElement>("[role=combobox]")
  if (menu) fireEvent.keyDown(menu, { key: "Enter" })
}

beforeAll(() => {
  i18n.loadAndActivate({ locale: "en", messages: {} })
  Element.prototype.scrollIntoView = nothing
  Element.prototype.hasPointerCapture = () => false
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})
beforeEach(() => {
  const strategies = Object.fromEntries(LAYOUTS.map((layout) => [layout.id, { render_type: layout.usesAi ? "llm" : "template" }]))
  expect(listDefaultRenderStrategies(strategies).sort()).toEqual(LAYOUTS.map((layout) => layout.id).sort())
  Object.assign(facts, { merged: { render_strategies: strategies, default_render_strategy: "llm", section_types: { activity_quiz: "Quiz" }, output_languages: ["en", "pt-BR"] }, done: true, wordTimings: true, keys: 1, part: null })
})
afterEach(cleanup)

describe.each(PAGES)("%s", (_name, load, expected) => {
  it("has a guide for each choice", async () => {
    await open(load)
    const found = new Map<string, string[]>()
    for (const guide of expected) found.set(guide.split(": ")[0], [])
    for (const { id } of guideWords()) {
      const setting = [...found.keys()].find((key) => id.startsWith(`guide-${key}-`))
      expect(setting, `${id} is not a guide of this page`).toBeDefined()
      found.get(setting!)!.push(id.slice(`guide-${setting}-`.length))
    }
    expect([...found].map(([setting, options]) => `${setting}: ${options.join(", ")}`)).toEqual(expected)
  })

  it("has no guide for a choice that isn't there", async () => {
    await open(load)
    const used = new Set([...document.querySelectorAll("[aria-describedby]")].flatMap(describedBy))
    for (const words of guideWords()) expect(used, `no control points at ${words.id}`).toContain(words.id)
  })

  it("has no choice without a guide", async () => {
    facts.keys = 2
    await open(load)
    for (const card of document.querySelectorAll<HTMLElement>("[data-settings-card]")) {
      if ([...WITHOUT_GUIDE, ...ONLY_SAYS].some((name) => within(card).queryByText(name))) continue
      expect(card.querySelector("[data-guide-text]"), card.textContent ?? "").not.toBeNull()
      const controls = card.matches("[role=switch]") ? [card] : [...card.querySelectorAll("[role=radio],[role=switch],[role=combobox],[data-option]")].filter((control) => !control.closest("[aria-hidden]"))
      for (const control of controls) {
        const [id] = describedBy(control)
        expect(id && document.getElementById(id)?.textContent?.trim(), control.textContent ?? "").toBeTruthy()
      }
    }
  })

  it("shows each choice's guide on focus, with the same name as its control", async () => {
    await open(load)
    for (const words of guideWords()) {
      const control = [...document.querySelectorAll<HTMLElement>("[data-option],[role=switch],a,button,input,[role=slider]")].find((candidate) => describedBy(candidate).includes(words.id) || candidate.closest("[role=group]")?.getAttribute("aria-describedby") === words.id)
      expect(control, words.id).toBeDefined()
      // Focus sent by hand, so the choices of an open menu take it too.
      const matches = control!.matches.bind(control)
      control!.matches = (selector: string) => selector === ":focus-visible" || matches(selector)
      act(() => void fireEvent.focus(control!))
      const shown = openGuide()?.querySelector("[data-guide-words]")
      expect(shown, words.id).not.toBeNull()
      const title = shown!.querySelector("p > b")!.textContent!
      expect(title).not.toBe("")
      if (control!.dataset.option) expect(control!.textContent).toContain(title)
      expect(openGuide()!.querySelector("[data-picture-area]")!.children.length).toBeGreaterThan(1)
    }
  })
})

it("says what to do first where a choice is not available yet", async () => {
  Object.assign(facts, { done: false, wordTimings: false })
  await open(PAGES[9][1])
  expect(document.getElementById("guide-translate-pictures-picked")?.textContent).toContain("Not available yet. Run Image descriptions first.")
  cleanup()
  await open(PAGES[10][1])
  expect(document.getElementById("guide-speech-highlighting-word")?.textContent).toContain("Not available yet. Needs an OpenAI API key.")
})

it("follows the page range, and gives no advice on a part book's fixed one", async () => {
  Object.assign(facts.merged, { start_page: 3, end_page: 5 })
  await open(PAGES[0][1])
  expect(document.getElementById("guide-extract-pages-range")?.textContent).toBe("Reads only these pages and skips the rest. Good for a quick try before the full book")
  cleanup()
  facts.part = { part: 1 }
  await open(PAGES[0][1])
  expect(document.getElementById("guide-extract-pages-range")?.textContent?.trim()).toBe("Reads only these pages and skips the rest.")
})
