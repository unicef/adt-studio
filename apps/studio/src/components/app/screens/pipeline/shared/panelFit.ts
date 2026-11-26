import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from "react"
import { useAiPanelOpen } from "@/hooks/use-ai-panel"
import { useSideRailOpen } from "@/hooks/use-side-rail"
import { useVariant } from "@/components/app/lab/variants"
import { railOpenWidth, useStoredRailWidth } from "@/components/app/screens/pipeline/rail/useRailWidth"
import { MINI_WIDTH, railTier } from "@/components/app/screens/pipeline/rail/railSizes"
import { fitPanels, panelWidths } from "./panelLayout"

type Panel = "rail" | "ai"

let fitted: Record<Panel, boolean> = { rail: false, ai: false }
const listeners = new Set<() => void>()

function setFitted(next: Partial<Record<Panel, boolean>>) {
  const merged = { ...fitted, ...next }
  if (merged.rail === fitted.rail && merged.ai === fitted.ai) return
  fitted = merged
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function useFitted(panel: Panel): boolean {
  return useSyncExternalStore(subscribe, () => fitted[panel], () => false)
}

export function usePanelFit(ref: RefObject<HTMLElement | null>) {
  const [railStored] = useSideRailOpen()
  const railStoredRef = useRef(railStored)
  // Lab left rail a/b: the fit uses the rail's real width (a: the stored drag; b: its tier), and a gives way
  // to the 72 px strip instead of disappearing (left-rail design §3.3, risk 5).
  const railview = useVariant("railview")
  const railviewRef = useRef(railview)
  railviewRef.current = railview
  const storedWidth = useStoredRailWidth()
  const evaluate = useRef<() => void>(() => {})

  useEffect(() => {
    const node = ref.current
    if (!node) return
    let narrowAi = false
    let narrowRail = false
    let width = node.clientWidth
    const run = () => {
      const view = railviewRef.current
      const widths = panelWidths(window.innerWidth)
      if (view === "a") widths.rail = railOpenWidth(window.innerWidth)
      else if (view === "b") widths.rail = railTier(window.innerWidth).width
      const { ai, rail } = fitPanels(width, widths, railStoredRef.current, undefined, view === "a" ? MINI_WIDTH : 0)
      if (ai !== narrowAi) setFitted({ ai })
      if (rail !== narrowRail) setFitted({ rail })
      narrowAi = ai
      narrowRail = rail
    }
    evaluate.current = run
    const observer = new ResizeObserver(([entry]) => {
      width = entry?.contentRect.width ?? node.clientWidth
      run()
    })
    observer.observe(node)
    return () => {
      evaluate.current = () => {}
      observer.disconnect()
      setFitted({ rail: false, ai: false })
    }
  }, [ref])

  useEffect(() => {
    railStoredRef.current = railStored
    evaluate.current()
  }, [railStored, railview, storedWidth])
}

function usePanelOpen(panel: Panel, [stored, setStored]: readonly [boolean, (open: boolean) => void]): [boolean, (open: boolean) => void] {
  const hiddenToFit = useFitted(panel)
  const setOpen = useCallback(
    (open: boolean) => {
      setFitted({ [panel]: false })
      setStored(open)
    },
    [panel, setStored],
  )
  return [stored && !hiddenToFit, setOpen]
}

export function useRailOpen() {
  return usePanelOpen("rail", useSideRailOpen())
}

export function useRightPanelOpen() {
  return usePanelOpen("ai", useAiPanelOpen())
}

let lastUserToggle = -Infinity

/**
 * R01: panels slide (width transition) only right after the user toggles one. When a rail opens or
 * closes because of a route, the data or a run, it changes instantly — a 300 ms slide moved the whole
 * screen (layout shift up to 0.77).
 */
export function panelSlides(): boolean {
  return typeof performance !== "undefined" && performance.now() - lastUserToggle < 600
}

export function focusPanelToggle(name: string) {
  lastUserToggle = typeof performance !== "undefined" ? performance.now() : 0
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const target = [...document.querySelectorAll<HTMLElement>(`[data-panel-toggle="${name}"]`)].find(
        (element) => !element.closest("[inert]") && element.getClientRects().length > 0,
      )
      target?.focus()
    }),
  )
}
