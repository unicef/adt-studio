/* eslint-disable lingui/no-unlocalized-strings -- dev-only lab chrome, never shipped */
import { useMemo, type ReactNode } from "react"
import { EngineClientOverride } from "../../engine/client"
import { DevToolbar, useLabParams, type LabControl } from "./DevToolbar"
import { BOOKS, mockEngine, type BookId } from "./mockEngine"

const CONTROLS: LabControl[] = [
  { key: "book", label: "Book", options: Object.entries(BOOKS).map(([value, b]) => ({ value, label: b.name })), cycle: true },
  { key: "engine", label: "Engine", options: [{ value: "fast", label: "1 s" }, { value: "slow", label: "6 s" }] },
]

/** Is the Add Book lab on? Dev builds only, with `?lab` in the address. */
export const labOn = () => import.meta.env.DEV && new URLSearchParams(window.location.search).has("lab")

/**
 * Dev-only lab around Add Book: the engine answers from a canned book (no AI call, no cost, no
 * key needed), picked in the toolbar. Drop any PDF to start.
 */
export function HierarchyLab({ children }: { children: ReactNode }) {
  const [values, set] = useLabParams(CONTROLS)
  const engine = useMemo(() => mockEngine(values.book as BookId, values.engine === "slow" ? 6000 : 1000), [values.book, values.engine])
  return (
    <EngineClientOverride.Provider value={engine}>
      {children}
      <DevToolbar controls={CONTROLS} values={values} onChange={set} note="Drop a PDF · Book = canned answers" />
    </EngineClientOverride.Provider>
  )
}
