import { useLayoutEffect, useRef, useState } from "react"

/**
 * The canvas size in CSS px, measured before the first paint and kept current with a ResizeObserver.
 * Concepts render nothing until it is known, so the first painted frame already has its final geometry.
 */
export function useCanvasSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState<{ width: number; height: number; dpr: number }>({ width: 0, height: 0, dpr: 1 })

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const read = (width: number, height: number) => {
      const next = { width: Math.round(width), height: Math.round(height), dpr: Math.min(2, window.devicePixelRatio || 1) }
      setSize((previous) => (previous.width === next.width && previous.height === next.height && previous.dpr === next.dpr ? previous : next))
    }
    const rect = node.getBoundingClientRect()
    read(rect.width, rect.height)
    const observer = new ResizeObserver(([entry]) => read(entry.contentRect.width, entry.contentRect.height))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return { ref, ...size }
}
