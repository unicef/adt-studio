import { useCallback, useSyncExternalStore } from "react"
import { createPersistentStore } from "@/hooks/create-persistent-store"
import { focusPanelToggle, useRailOpen } from "@/components/app/screens/pipeline/shared/panelFit"
import { MINI_WIDTH, RAIL_SNAP, STRIP_BELOW, clampRailWidth, railTier, type RailTier } from "./railSizes"

/** One stored width for Storyboard and every stage, per machine (left-rail design §3.3). `null` = follow the tier. */
const widthStore = createPersistentStore<number | null>(
  "adt.side-rail.width",
  null,
  (value): value is number | null => value === null || (typeof value === "number" && Number.isFinite(value)),
)

/** The full rail opened over the content while the layout forces the strip (narrow window). */
let overlay = false
const overlayListeners = new Set<() => void>()
function setOverlay(next: boolean) {
  if (overlay === next) return
  overlay = next
  for (const listener of overlayListeners) listener()
}
function subscribeOverlay(listener: () => void) {
  overlayListeners.add(listener)
  return () => {
    overlayListeners.delete(listener)
  }
}

function subscribeViewport(listener: () => void) {
  window.addEventListener("resize", listener)
  return () => window.removeEventListener("resize", listener)
}
const viewportWidth = () => (typeof window === "undefined" ? 1440 : window.innerWidth)

export function useViewportWidth(): number {
  return useSyncExternalStore(subscribeViewport, viewportWidth, () => 1440)
}

/** The stored drag width (`null` = the tier's). */
export function useStoredRailWidth(): number | null {
  return widthStore.use()[0]
}

/** The width the rail has when open: the stored drag, else the tier's default. Read by `usePanelFit`. */
export function railOpenWidth(viewport: number): number {
  const stored = widthStore.get()
  return stored == null ? railTier(viewport).width : clampRailWidth(stored)
}

export interface RailLayout {
  tier: RailTier
  /** Width of the open rail (A: stored or tier; B: tier). */
  width: number
  /** A: the rail is the 72 px strip (collapsed, or the window/canvas forces it). */
  mini: boolean
  /** The strip is forced by the layout (not by the user): expanding opens the rail over the content. */
  forced: boolean
  /** The full rail is shown over the content. */
  overlay: boolean
  /** Shown width now. */
  shown: number
  setWidth: (width: number) => void
  resetWidth: () => void
  collapse: () => void
  expand: () => void
  closeOverlay: () => void
}

export function useRailLayout(mode: "a" | "b"): RailLayout {
  const viewport = useViewportWidth()
  const tier = railTier(viewport)
  const [stored, setStored] = widthStore.use()
  const [open, setOpen] = useRailOpen()
  const overlayOn = useSyncExternalStore(subscribeOverlay, () => overlay, () => false)
  const width = mode === "a" && stored != null ? clampRailWidth(stored) : tier.width
  const narrow = viewport < STRIP_BELOW
  const forced = mode === "a" && narrow
  const mini = mode === "a" && (!open || narrow)

  const setWidth = useCallback(
    (next: number) => {
      if (next < RAIL_SNAP) {
        setOpen(false)
        return
      }
      setStored(clampRailWidth(next))
    },
    [setOpen, setStored],
  )
  const resetWidth = useCallback(() => setStored(null), [setStored])
  const collapse = useCallback(() => {
    setOverlay(false)
    setOpen(false)
    focusPanelToggle("rail-show")
  }, [setOpen])
  const expand = useCallback(() => {
    if (narrow) {
      setOverlay(true)
      return
    }
    setOpen(true)
    focusPanelToggle("rail-hide")
  }, [narrow, setOpen])
  const closeOverlay = useCallback(() => setOverlay(false), [])

  return {
    tier,
    width,
    mini,
    forced,
    overlay: mini && overlayOn,
    shown: mode === "a" ? (mini ? MINI_WIDTH : width) : open ? width : 0,
    setWidth,
    resetWidth,
    collapse,
    expand,
    closeOverlay,
  }
}
