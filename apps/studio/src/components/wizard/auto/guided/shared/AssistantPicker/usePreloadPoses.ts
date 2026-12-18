import { useEffect } from "react"
import { ASSISTANT_IDS } from "@/hooks/use-assistant-prefs"
import { livePictures } from "../live/face"

let preloaded = false

/**
 * Decodes every character's live-face layers when the browser is idle, once per page load, so a pick
 * swaps characters without a blank frame.
 */
export function usePreloadPoses() {
  useEffect(() => {
    if (preloaded || typeof window === "undefined") return
    const load = () => {
      preloaded = true
      for (const id of ASSISTANT_IDS) {
        const { face, front } = livePictures(id)
        for (const src of front ? [face, front] : [face]) {
          const img = new Image()
          img.decoding = "async"
          img.src = src
          img.decode?.().catch(() => {})
        }
      }
    }
    if ("requestIdleCallback" in window) {
      const handle = window.requestIdleCallback(load, { timeout: 1200 })
      return () => window.cancelIdleCallback(handle)
    }
    const handle = setTimeout(load, 400)
    return () => clearTimeout(handle)
  }, [])
}
