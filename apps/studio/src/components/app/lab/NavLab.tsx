import { useCallback, useEffect } from "react"
import { useLingui } from "@lingui/react/macro"
import { Eraser, FlaskConical, LayoutTemplate, Link2, PanelBottom, RotateCcw, ShieldCheck } from "lucide-react"
import { useRouter, useRouterState } from "@tanstack/react-router"
import { createPersistentStore } from "@/hooks/create-persistent-store"
import { readThemeMode, setThemeMode } from "@/lib/theme"
import { IN_LAB_FRAME } from "./frame"
import { DevToolbar, type LabControl, type LabGroup, type LabValues } from "./DevToolbar"
import { clearAddedOutputs, clearNeedsDismissed } from "./outputs"
import { setBookSim, type BookSim } from "./bookSim"
import { resetNextSkipped } from "@/components/app/screens/pipeline/shared/contentFlow"
import { stopScenario } from "./simulate"
import { playRunFocusDemo } from "./runFocusDemo"
import { clearActiveState } from "./testPlan/states"
import { RECOMMENDED, TEST_BOOKS } from "./testPlan/tests"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import { VerifyPanel } from "./verify/VerifyPanel"
import { verifyModeStore } from "./verify/stores"
import { applyStageState, clearStageState, pageKeyFor, useActiveStageState, useStageStates } from "./stageStates"
import { getVariant, resetVariants, setVariantValue, stepOf, useVariants, VARIANT_GROUPS, type VariantKey } from "./variants"

export const NAV_LAB_PARAM = "navlab"

/** The dock setups the team still picks from (user decision, 26 Nov): every other dock combination was dropped. */
const DOCK_SETS = {
  "path-tiles": { docklayout: "path", dockfocus: "tiles", setupsplit: "before" },
  "flat-tiles": { docklayout: "flat", dockfocus: "tiles", setupsplit: "before" },
  "flat-tray": { docklayout: "flat", dockfocus: "tray", setupsplit: "before" },
} as const
type DockSet = keyof typeof DOCK_SETS

function dockSetOf(variants: { docklayout: string; dockfocus: string }): DockSet {
  if (variants.docklayout === "path") return "path-tiles"
  return variants.dockfocus === "tray" ? "flat-tray" : "flat-tiles"
}

const DOCK_KEYS = ["docklayout", "sbsim", "setupsplit", "dockfocus", "dockpin"] as const

/** The screen choices still open for the team (user, 26 Nov): Screens tab. Decided switches were removed. */
const SCREEN_KEYS = ["resultsview", "quizlook", "runfocus", "sectionpage"] as const satisfies readonly VariantKey[]
/** Test tools (Simulate tab). */
const SIM_KEYS = ["failsim", "sbsim"] as const satisfies readonly VariantKey[]
/** A screen choice only shows where it applies. */
function screenKeyApplies(key: (typeof SCREEN_KEYS)[number], slug: string | null): boolean {
  if (key === "resultsview") return slug !== "extract" && slug !== "sectioning"
  if (key === "quizlook") return slug === "quizzes"
  if (key === "sectionpage") return slug === "sectioning"
  return true
}
const EXTRACT_KEYS = ["exbstate"] as const
const LEFT_OUT_STORES = [
  "adt.extract.left-out.dismissed",
  "adt.extract.left-out.judge-mode",
  "adt.extract.left-out.judgements",
  "adt.extract.left-out.marks",
  "adt.extract.left-out.review",
  "adt.extract.left-out.second-opinion.v2",
  "adt.extract.left-out.show-all",
  "adt.extract.left-out.language-ok",
] as const
const RESET_PARAM = "lab-reset"

function bookInPath(): string | null {
  const [, root, book] = window.location.pathname.split("/")
  return root === "pipeline" && book ? decodeURIComponent(book) : null
}

function resetLeftOutReview() {
  const book = bookInPath()
  if (book) {
    for (const key of LEFT_OUT_STORES) {
      try {
        const all = JSON.parse(window.localStorage.getItem(key) ?? "{}") as Record<string, unknown>
        delete all[book]
        window.localStorage.setItem(key, JSON.stringify(all))
      } catch {
        window.localStorage.removeItem(key)
      }
    }
  }
  setVariantValue("exbstate", "real")
  clearStageState()
  const url = new URL(window.location.href)
  url.searchParams.delete(RESET_PARAM)
  url.searchParams.delete("page")
  window.location.replace(url.toString())
}


interface NavLabState {
  on: boolean
  book: string
  screen: string
}

const store = createPersistentStore<NavLabState>(
  "adt.lab.navlab",
  { on: false, book: "all", screen: "storyboard" },
  (value): value is NavLabState => typeof value === "object" && value !== null && "book" in value && "screen" in value,
)

export const useNavLab = store.use

export function setNavLabOn(on: boolean) {
  // A lab link (`?lab-frame=1`) already carries its own choices in `lab-v`; resetting to the recommended set would drop them.
  if (on && !IN_LAB_FRAME) applyRecommended()
  else setBookSim("real")
  store.set((current) => ({ ...current, on }))
}

function applyRecommended(overrides: Partial<Record<VariantKey, string>> = {}) {
  const kept: Partial<Record<VariantKey, string>> = Object.fromEntries(DOCK_KEYS.map((key) => [key, getVariant(key)]))
  resetVariants()
  for (const [key, value] of Object.entries({ ...RECOMMENDED, ...kept, ...overrides })) setVariantValue(key as VariantKey, value)
}

const BOOKS: Record<string, { label: string; sim: BookSim }> = {
  none: { label: TEST_BOOKS.fresh, sim: "real" },
  storyboard: { label: TEST_BOOKS.done, sim: "storyboard" },
  some: { label: TEST_BOOKS.done, sim: "some" },
  all: { label: TEST_BOOKS.done, sim: "all" },
  warning: { label: TEST_BOOKS.done, sim: "warning" },
  error: { label: TEST_BOOKS.done, sim: "error" },
}

function pathFor(book: string, screen: string): string {
  const label = BOOKS[book]?.label ?? TEST_BOOKS.done
  if (screen === "output") return `/pipeline/${label}/captions`
  if (screen === "output-page") return `/pipeline/${label}/captions?page=pg008009`
  if (screen === "setup") return `/pipeline/${label}/sectioning`
  if (book === "none") return `/pipeline/${label}`
  return `/pipeline/${label}/pages/pg008009`
}

export function NavLab() {
  const { t, i18n } = useLingui()
  const router = useRouter()
  const pathname = useRouterState({ select: (routerState) => routerState.location.pathname })
  const stageStates = useStageStates()
  const [activeStage] = useActiveStageState()
  const [verifying, setVerifying] = verifyModeStore.use()
  const pageKey = pageKeyFor(pathname)
  const pageStates = (pageKey && stageStates?.byPage[pageKey]) || []
  const variants = useVariants()
  const [state, setState] = store.use()

  const books = [
    { value: "none", label: t`None` },
    { value: "storyboard", label: t`Storyboard run` },
    { value: "some", label: t`Some` },
    { value: "all", label: t`All` },
    { value: "warning", label: t`Warning` },
    { value: "error", label: t`Error` },
  ]

  const slug = stepOf(pathname)?.slug ?? null
  const themeControl: LabControl = {
    key: "theme",
    label: t`Theme`,
    options: [
      { value: "light", label: t`Light` },
      { value: "dark", label: t`Dark` },
    ],
  }
  const variantControl = (key: VariantKey): LabControl => {
    const group = VARIANT_GROUPS.find((entry) => entry.key === key)
    return {
      key,
      label: group ? i18n._(group.label) : key,
      options: (group?.options ?? []).map((option) => ({ value: option.value, label: i18n._(option.label), hint: i18n._(option.hint) })),
    }
  }

  const groups: LabGroup[] = [
    {
      key: "dock",
      label: t`Dock`,
      icon: <PanelBottom className="size-3.5" />,
      controls: [
        {
          // The three dock setups left for the team to pick from; each sets the layout plus its Extract / Sectioning
          // arrangement (Add button uses `setupsplit`, Every step uses `dockfocus`).
          key: "dockset",
          label: t`Dock`,
          options: [
            { value: "path-tiles", label: t`Add button + two tiles` },
            { value: "flat-tiles", label: t`Every step + two tiles` },
            { value: "flat-tray", label: t`Every step + tray` },
          ],
        },
        {
          key: "dockpin",
          label: t`Keep menu open`,
          options: [
            { value: "off", label: t`Off` },
            { value: "on", label: t`On` },
          ],
        },
      ],
      note: t`Decided: Storyboard first, Ink · theme, every step as a tile, sheet card, scale highlight, instant screen changes. Outputs join the book once they run.`,
    },
    {
      key: "screens",
      label: t`Screens`,
      icon: <LayoutTemplate className="size-3.5" />,
      controls: SCREEN_KEYS.filter((key) => screenKeyApplies(key, slug)).map((key) => variantControl(key)),
      note: t`The screen choices still open for the team. Hover an option for what it does.`,
    },
    {
      key: "simulate",
      label: t`Simulate`,
      icon: <FlaskConical className="size-3.5" />,
      controls: [...SIM_KEYS.map((key) => variantControl(key)), { key: "book", label: t`Book state`, options: books }, themeControl],
      note: t`Test tools, not design choices: fake a failure, a Storyboard state or a book's progress.`,
    },
  ]
  const controls: LabControl[] = []

  const go = useCallback(
    (book: string, screen: string) => {
      const path = pathFor(book, screen)
      const navigate = (next: string) => router.history.push(next)
      setBookSim((BOOKS[book] ?? BOOKS.all).sim)
      clearActiveState()
      stopScenario()
      clearAddedOutputs()
      clearNeedsDismissed()
      navigate(path)
    },
    [router],
  )

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get(RESET_PARAM) === "left-out") {
      resetLeftOutReview()
      return
    }
    for (const key of EXTRACT_KEYS) {
      const value = params.get(`lab-${key}`)
      if (value) setVariantValue(key, value)
    }
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (!params.has(NAV_LAB_PARAM)) return
    const overrides = Object.fromEntries(DOCK_KEYS.flatMap((key) => (params.get(`nl-${key}`) ? [[key, params.get(`nl-${key}`) ?? ""]] : [])))
    const book = params.get("nl-book") ?? state.book
    const screen = params.get("nl-screen") ?? state.screen
    const theme = params.get("nl-theme")
    applyRecommended(overrides)
    if (theme === "light" || theme === "dark") setThemeMode(theme)
    setState({ on: true, book, screen })
    go(book, screen)
  }, [])

  const values: LabValues = {
    stagestate: activeStage && activeStage.page === pageKey ? activeStage.id : "real-data",
    docklayout: variants.docklayout,
    dockset: dockSetOf(variants),
    sbsim: variants.sbsim,
    setupsplit: variants.setupsplit,
    dockfocus: variants.dockfocus,
    dockpin: variants.dockpin,
    ...Object.fromEntries([...SCREEN_KEYS, ...SIM_KEYS].map((key) => [key, variants[key]])),
    book: BOOKS[state.book] ? state.book : "all",
    theme: readThemeMode() === "dark" ? "dark" : "light",
  }

  const onChange = (key: string, value: string) => {
    if (key === "stagestate") {
      if (value === "real-data") {
        clearStageState()
        return
      }
      const state = pageStates.find((candidate) => candidate.id === value)
      if (state && pageKey) applyStageState(pageKey, state)
      return
    }
    if (([...SCREEN_KEYS, ...SIM_KEYS] as readonly string[]).includes(key)) {
      setVariantValue(key as VariantKey, value)
      // Running · Focus only shows during a run: play a looping demo run so each option can be seen.
      if (key === "runfocus") playRunFocusDemo(pathname, (next) => router.history.push(next))
      return
    }
    if (key === "dockset") {
      const set = DOCK_SETS[value as DockSet] ?? DOCK_SETS["flat-tiles"]
      setVariantValue("docklayout", set.docklayout)
      setVariantValue("dockfocus", set.dockfocus)
      setVariantValue("setupsplit", set.setupsplit)
      return
    }
    if ((DOCK_KEYS as readonly string[]).includes(key)) {
      setVariantValue(key as VariantKey, value)
      return
    }
    if (key === "theme") {
      setThemeMode(value === "dark" ? "dark" : "light")
      setState((current) => ({ ...current }))
      return
    }
    const next = { ...state, [key]: value }
    next.screen = "storyboard"
    if (key === "book") resetNextSkipped()
    setState(next)
    go(next.book, next.screen)
  }

  const copyLink = () => {
    const url = new URL(window.location.origin + "/")
    url.searchParams.set(NAV_LAB_PARAM, "1")
    for (const key of DOCK_KEYS) url.searchParams.set(`nl-${key}`, variants[key])
    url.searchParams.set("nl-book", state.book)
    url.searchParams.set("nl-screen", state.screen)
    url.searchParams.set("nl-theme", values.theme)
    void navigator.clipboard?.writeText(url.toString())
  }

  return (
    <>
    <DevToolbar
      controls={verifying ? [] : controls}
      groups={
        verifying
          ? [{ key: "verify", label: pageKey ? getStageLabelI18n(pageKey) : t`This screen`, icon: <ShieldCheck className="size-3.5" />, controls: [], content: <VerifyPanel page={pageKey} stageStates={stageStates} active={activeStage} /> }]
          : groups
      }
      toggle={{ label: t`Verify`, hint: t`Verification mode: step through this stage's states and mark each one`, on: verifying, onChange: setVerifying }}
      values={values}
      onChange={onChange}
      actions={[
        { key: "restart", label: t`Restart this state`, icon: <RotateCcw className="size-3.5" />, onClick: () => go(state.book, state.screen) },
        { key: "link", label: t`Copy a link to this combination`, icon: <Link2 className="size-3.5" />, onClick: copyLink },
        { key: "reset-left-out", label: t`Reset left-out review for this book (AI answers, checks, dismissals)`, icon: <Eraser className="size-3.5" />, onClick: resetLeftOutReview },
      ]}
    />
    </>
  )
}
