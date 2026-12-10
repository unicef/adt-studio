/**
 * Run focus (quiz-streaming design §3.1): an item **arrives** when its own saved data flips to done between two
 * refetches. The done set seen when the run view first shows is the baseline, never an arrival. Several arrivals at
 * once: the last one in book order is the candidate. The focus changes at most every `dwellMs`; a newer candidate
 * replaces a waiting one, nothing queues. Never derived from a count.
 */
export interface FocusState {
  /** Keys done at the last look (the baseline on the first call). */
  done: ReadonlySet<string>
  focusKey: string | null
  /** When the focus last changed (ms). */
  swappedAt: number
  /** An arrival waiting for the dwell to pass. */
  pending: string | null
  /** Recent arrivals with their time (for the Arrivals board's New chips). */
  arrivals: ReadonlyMap<string, number>
}

export const EMPTY_FOCUS: FocusState = { done: new Set(), focusKey: null, swappedAt: -Infinity, pending: null, arrivals: new Map() }

export function nextFocus(prev: FocusState | null, nowDone: ReadonlySet<string>, order: readonly string[], now: number, dwellMs: number, paused = false): FocusState {
  if (!prev) return { ...EMPTY_FOCUS, done: new Set(nowDone) }
  const arrived = order.filter((key) => nowDone.has(key) && !prev.done.has(key))
  const arrivals = new Map(prev.arrivals)
  for (const key of arrived) arrivals.set(key, now)
  const candidate = arrived.length > 0 ? arrived[arrived.length - 1] : prev.pending
  let { focusKey, swappedAt } = prev
  let pending = candidate
  if (candidate && !paused && now - prev.swappedAt >= dwellMs) {
    focusKey = candidate
    swappedAt = now
    pending = null
  }
  return { done: new Set(nowDone), focusKey, swappedAt, pending, arrivals }
}
