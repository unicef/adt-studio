import { useEffect } from "react"
import { ASSISTANT_IDS } from "@/hooks/use-assistant-prefs"
import { livePictures } from "../live/face"

/** Set once the pictures are on their way, so they load once per page load. */
let preloaded = false

/**
 * Fetches and decodes every character's live-face layers (the faceless painting, and the layer in
 * front of the face) shortly after the picker appears, so a pick swaps characters without a blank
 * frame. Waits for the browser to be idle (or a moment where it can't say), and only once per page load.
 */
export function usePreloadPoses() {
  useEffect(() => {
    if (preloaded || typeof window === "undefined") return
    const load = () => {
      preloaded = true
      for (const id of ASSISTANT_IDS) {
        if (id === "orb") continue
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
