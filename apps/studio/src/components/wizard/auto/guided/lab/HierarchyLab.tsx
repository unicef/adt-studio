/* eslint-disable lingui/no-unlocalized-strings -- dev-only lab chrome, never shipped */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { EngineClientOverride } from "../../engine/client"
import { DevToolbar, useLabParams, type LabAction, type LabControl } from "./DevToolbar"
import { LabContext, type LabApi, type LabFlowApi } from "./LabContext"
import { END_STATES, useMockCreate, type EndState } from "./mockCreate"
import { BOOKS, mockEngine, type BookId } from "./mockEngine"
import { pickPdf, samplePdf } from "./samplePdf"

const CONTROLS: LabControl[] = [
  { key: "book", label: "Book", options: Object.entries(BOOKS).map(([value, b]) => ({ value, label: b.name })), cycle: true },
  { key: "engine", label: "Engine", options: [{ value: "fast", label: "1 s" }, { value: "slow", label: "6 s" }] },
  { key: "endState", label: "Ending state", options: [...END_STATES] },
  { key: "assistant", label: "Assistant", options: [{ value: "setting", label: "Setting" }, { value: "wizard", label: "Wizard" }, { value: "serious", label: "Serious" }] },
  { key: "jump", label: "Jump", options: [{ value: "none", label: "No" }, { value: "pages", label: "To Pages" }, { value: "end", label: "To the ending" }] },
  // The start screen (start/ModeChoice): skipped by default; "cards" is the shipped design, "rows" a variant.
  { key: "start", label: "Start screen", options: [{ value: "skip", label: "Skip" }, { value: "cards", label: "Cards (shipped)" }, { value: "rows", label: "Rows" }] },
]

/** Is the Add Book lab on? Dev builds only, with `?lab` in the address. */
export const labOn = () => import.meta.env.DEV && new URLSearchParams(window.location.search).has("lab")

/** Does the lab open on the start screen (`?lab&start=cards|rows`) instead of going straight into the assistant? Read once, when Add Book opens. */
export const labStart = () => {
  const start = new URLSearchParams(window.location.search).get("start")
  return start === "cards" || start === "rows"
}

/**
 * Dev-only lab around Add Book: the engine answers from a canned book (no AI call, no cost, no
 * key needed), the create run can be canned too (no book saved), and the toolbar flips the
 * design variants for the Pages screen; Ending state fakes the set-up run (no book saved). Every variant defaults to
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

  const api: LabApi = {
    values,
    create: values.endState === "real" ? null : mock,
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
