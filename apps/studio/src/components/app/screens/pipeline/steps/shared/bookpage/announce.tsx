import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"

type Tone = "polite" | "assertive"
type Announce = (words: string, tone: Tone) => void

const AnnounceContext = createContext<Announce>(() => {})

/**
 * One message for screen readers per moment. The two regions are on the screen before anything is said in them (a
 * region that arrives already filled is often skipped), and rows that say the same words at once are heard once.
 */
export function Announcer({ children }: { children: ReactNode }) {
  const [said, setSaid] = useState<Record<Tone, string>>({ polite: "", assertive: "" })
  const waiting = useRef<Record<Tone, Set<string>>>({ polite: new Set(), assertive: new Set() })
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const announce = useCallback<Announce>((words, tone) => {
    waiting.current[tone].add(words)
    window.clearTimeout(timer.current)
    // Emptied first: the same words twice ("Saved") are two messages.
    setSaid({ polite: "", assertive: "" })
    timer.current = window.setTimeout(() => {
      const next = waiting.current
      waiting.current = { polite: new Set(), assertive: new Set() }
      setSaid({ polite: [...next.polite].join(". "), assertive: [...next.assertive].join(". ") })
    }, 60)
  }, [])
  const regions = useMemo(
    () => (
      <>
        <p role="status" className="sr-only">
          {said.polite}
        </p>
        <p role="alert" className="sr-only">
          {said.assertive}
        </p>
      </>
    ),
    [said],
  )
  return (
    <AnnounceContext.Provider value={announce}>
      {children}
      {regions}
    </AnnounceContext.Provider>
  )
}

/** Says `words` when they appear and when they change; null says nothing. */
export function useAnnounce(words: string | null, tone: Tone = "polite") {
  const announce = useContext(AnnounceContext)
  useEffect(() => {
    if (words) announce(words, tone)
  }, [announce, words, tone])
}
