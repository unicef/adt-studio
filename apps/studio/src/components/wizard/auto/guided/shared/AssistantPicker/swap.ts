import { useSyncExternalStore } from "react"

/**
 * How the card's character changes when another personality is picked. "shake" is the shipped one
 * (the new character cuts in and shakes once); the others are being compared in the dev-only lab
 * (lab/AdtSwapLab.tsx, `?swap=` in the URL). Only dev builds read the URL.
 */
export const SWAPS = ["shake", "pop", "slide", "drop", "flip", "poof"] as const
export type Swap = (typeof SWAPS)[number]
export const DEFAULT_SWAP: Swap = "shake"

/** How long the leaving character stays on screen, per swap (ms). */
export const SWAP_OUT_MS: Record<Swap, number> = { shake: 0, pop: 200, slide: 260, drop: 220, flip: 170, poof: 280 }

const subscribe = (on: () => void) => {
  window.addEventListener("popstate", on)
  window.addEventListener("lab:params", on)
  return () => {
    window.removeEventListener("popstate", on)
    window.removeEventListener("lab:params", on)
  }
}
const readSwap = (): Swap => {
  const raw = new URLSearchParams(window.location.search).get("swap")
  return SWAPS.find((s) => s === raw) ?? DEFAULT_SWAP
}

/** The swap to play: the URL's in dev builds, else the shipped one. */
export function useSwap(): Swap {
  const fromUrl = useSyncExternalStore(subscribe, readSwap, () => DEFAULT_SWAP)
  return import.meta.env.DEV ? fromUrl : DEFAULT_SWAP
}
