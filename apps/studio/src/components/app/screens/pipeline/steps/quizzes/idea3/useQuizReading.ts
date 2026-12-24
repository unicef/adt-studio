import { useCallback, useRef, useState, type RefObject } from "react"
import { useScrollSpy } from "../../shared/pagebypage/useScrollSpy"

/**
 * The quiz being read: the one at the top of the column, or the one the person clicked or typed in until another one
 * reaches the top. `go` brings a quiz to the top.
 */
export function useQuizReading(scroller: RefObject<HTMLElement | null>, keys: readonly string[]) {
  const spy = useScrollSpy(scroller, keys, { flash: true })
  const [picked, setPicked] = useState<{ key: string; top: string | null } | null>(null)
  const top = useRef(spy.active)
  top.current = spy.active
  const pick = useCallback((key: string) => setPicked({ key, top: top.current }), [])
  const spyGo = spy.go
  const go = useCallback(
    (key: string) => {
      setPicked(null)
      spyGo(key)
    },
    [spyGo],
  )
  const at = picked && picked.top === spy.active && keys.includes(picked.key) ? picked.key : spy.active
  return { active: at !== null && keys.includes(at) ? at : (keys[0] ?? null), go, pick }
}
