/* eslint-disable lingui/no-unlocalized-strings -- dev-only lab chrome, never shipped */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { EngineClientOverride } from "../../engine/client"
import { DevToolbar, useLabParams, type LabAction, type LabControl } from "./DevToolbar"
import { ENDINGS, END_VARIANTS } from "./ending/EndingVariants"
import { LabContext, type LabApi, type LabFlowApi } from "./LabContext"
import { END_STATES, useMockCreate, type EndState } from "./mockCreate"
import { BOOKS, mockEngine, type BookId } from "./mockEngine"
import { PAGES_VARIANTS, PICKERS } from "./pages/PagesVariants"
import { pickPdf, samplePdf } from "./samplePdf"
import { ReplyTip, TipsLayer, TOUR_VARIANTS } from "./tour/TourVariants"
import { forget, replayCurrent } from "./tour/tips"
import "./lab.css"

const CONTROLS: LabControl[] = [
  { key: "book", label: "Book", options: Object.entries(BOOKS).map(([value, b]) => ({ value, label: b.name })), cycle: true },
  { key: "engine", label: "Engine", options: [{ value: "fast", label: "1 s" }, { value: "slow", label: "6 s" }] },
  { key: "tour", label: "Tour", options: [...TOUR_VARIANTS] },
  { key: "pages", label: "Pages", options: [...PAGES_VARIANTS] },
  { key: "end", label: "Ending", options: [...END_VARIANTS] },
  { key: "endState", label: "Ending state", options: [...END_STATES] },
  { key: "jump", label: "Jump", options: [{ value: "none", label: "No" }, { value: "pages", label: "To Pages" }, { value: "end", label: "To the ending" }] },
]

/** Is the Add Book lab on? Dev builds only, with `?lab` in the address. */
export const labOn = () => import.meta.env.DEV && new URLSearchParams(window.location.search).has("lab")

/**
 * Dev-only lab around Add Book: the engine answers from a canned book (no AI call, no cost, no
 * key needed), the create run can be canned too (no book saved), and the toolbar flips the
 * design variants for the tips, the Pages screen and the ending. Every variant defaults to
 * "now", the shipped design.
 */
export function HierarchyLab({ children }: { children: ReactNode }) {
  const [values, set] = useLabParams(CONTROLS)
  const engine = useMemo(() => mockEngine(values.book as BookId, values.engine === "slow" ? 6000 : 1000), [values.book, values.engine])
  const [toast, setToast] = useState<string | null>(null)
  useEffect(() => {
    if (!toast) return
    const t = window.setTimeout(() => setToast(null), 2600)
    return () => window.clearTimeout(t)
  }, [toast])
  const mock = useMockCreate(values.endState as EndState, (label) => setToast(`Lab: would open the book “${label}” (nothing was saved)`))
  const flow = useRef<LabFlowApi | null>(null)
  const jumped = useRef("")

  // ?resetTips in the address: forget every tip once on load (and drop the flag, so a reload keeps state).
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has("resetTips")) return
    forget()
    url.searchParams.delete("resetTips")
    window.history.replaceState(window.history.state, "", url)
  }, [])

  const jump = (to: string, force = false) => {
    const f = flow.current
    // The toolbar's buttons work whenever the book has been read (also from the ending, to replay it);
    // the ?jump= flag waits for the Check screens.
    if (!f || (!force && !f.ready) || (to === "end" && !f.create)) return
    if (!force && jumped.current === `${f.fileKey}-${to}`) return
    jumped.current = `${f.fileKey}-${to}`
    // Check's own Next, as many times as it takes (Go only opens screens already passed).
    if (to === "pages" && f.screens.includes("pages")) for (let k = f.screens.indexOf(f.at); k < f.screens.indexOf("pages"); k++) f.next()
    if (to === "end") f.create?.()
  }
  const valuesRef = useRef(values)
  valuesRef.current = values

  const tips = values.tour !== "now"
  const ending = ENDINGS[values.end]
  const api: LabApi = {
    values,
    create: values.endState === "real" ? null : mock,
    tips,
    replayTips: replayCurrent,
    Tips: tips ? TipsLayer : null,
    slots: tips ? { "reply-tip": ReplyTip } : {},
    Ending: ending ? { says: ending.says, Panel: ending.Panel } : null,
    Pages: PICKERS[values.pages] ?? null,
    flow,
    onFlow: () => {
      const to = valuesRef.current.jump
      if (to !== "none") window.setTimeout(() => jump(to), 300)
    },
  }

  const actions: LabAction[] = [
    { key: "pdf12", label: "Load a 12-page PDF", onClick: () => pickPdf(samplePdf(12)) },
    { key: "pdf300", label: "Load a 300-page PDF", onClick: () => pickPdf(samplePdf(300)) },
    { key: "pages", label: "Go to Pages", onClick: () => jump("pages", true) },
    { key: "end", label: "Set up now (ending)", onClick: () => jump("end", true) },
    { key: "reset", label: "Reset tips (seen)", onClick: () => forget() },
  ]
  return (
    <EngineClientOverride.Provider value={engine}>
      <LabContext.Provider value={api}>
        {children}
        <DevToolbar dock="left" controls={CONTROLS} values={values} onChange={set} actions={actions} note="Drop a PDF or load one · Book = canned answers · ` hides" />
        {toast && (
          <div role="status" className="fixed bottom-24 left-1/2 z-[2147483001] -translate-x-1/2 rounded-full bg-zinc-900/90 px-4 py-2 text-[13px] font-medium text-white shadow-lg">
            {toast}
          </div>
        )}
      </LabContext.Provider>
    </EngineClientOverride.Provider>
  )
}
