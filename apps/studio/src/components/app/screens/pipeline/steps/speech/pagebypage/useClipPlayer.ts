import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"

/** The playing clip's time, read only by that clip's card (so the screen doesn't redraw on every frame). */
export interface ClipClock {
  subscribe: (listener: () => void) => () => void
  get: () => number
}

export interface ClipPlayback {
  /** The clip in the player (playing or paused part way), or null. */
  id: string | null
  playing: boolean
  duration: number
  /** The clip that failed to play last, if any. */
  failedId: string | null
}

const IDLE: ClipPlayback = { id: null, playing: false, duration: 0, failedId: null }

function createClock() {
  let time = 0
  const listeners = new Set<() => void>()
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    get: () => time,
    set: (next: number) => {
      if (next === time) return
      time = next
      for (const listener of listeners) listener()
    },
  }
}

const NO_CLOCK: ClipClock = { subscribe: () => () => undefined, get: () => 0 }

/** The time of a clip card's clock (0 without one). */
export function useClipTime(clock: ClipClock | null): number {
  const source = clock ?? NO_CLOCK
  return useSyncExternalStore(source.subscribe, source.get)
}

/**
 * One audio player for the whole Read aloud screen: starting a clip stops the one before it. The `<audio>`
 * element (`audioRef`, a callback ref) is rendered once by the screen. While a clip plays its time is read on
 * every animation frame into `clock`, which only the playing card listens to.
 */
export function useClipPlayer() {
  const [element, setElement] = useState<HTMLAudioElement | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null)
  audio.current = element
  const [state, setState] = useState<ClipPlayback>(IDLE)
  const idRef = useRef<string | null>(null)
  const frame = useRef(0)
  const clock = useMemo(createClock, [])

  useEffect(() => {
    const player = element
    if (!player) return
    const tick = () => {
      clock.set(player.currentTime)
      frame.current = requestAnimationFrame(tick)
    }
    const onPlay = () => {
      setState((current) => ({ ...current, playing: true }))
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(tick)
    }
    const onPause = () => {
      cancelAnimationFrame(frame.current)
      clock.set(player.currentTime)
      setState((current) => ({ ...current, playing: false }))
    }
    const onEnded = () => {
      cancelAnimationFrame(frame.current)
      idRef.current = null
      clock.set(0)
      setState((current) => ({ ...IDLE, failedId: current.failedId }))
    }
    const onMeta = () => setState((current) => ({ ...current, duration: Number.isFinite(player.duration) ? player.duration : 0 }))
    const onError = () => {
      cancelAnimationFrame(frame.current)
      const failed = idRef.current
      idRef.current = null
      clock.set(0)
      setState({ ...IDLE, failedId: failed })
    }
    player.addEventListener("play", onPlay)
    player.addEventListener("pause", onPause)
    player.addEventListener("ended", onEnded)
    player.addEventListener("loadedmetadata", onMeta)
    player.addEventListener("durationchange", onMeta)
    player.addEventListener("error", onError)
    return () => {
      cancelAnimationFrame(frame.current)
      player.removeEventListener("play", onPlay)
      player.removeEventListener("pause", onPause)
      player.removeEventListener("ended", onEnded)
      player.removeEventListener("loadedmetadata", onMeta)
      player.removeEventListener("durationchange", onMeta)
      player.removeEventListener("error", onError)
      player.pause()
    }
  }, [element, clock])

  /** Plays the clip, pauses it when it is the one playing, or resumes it when it is the one paused. */
  const toggle = useCallback(
    (id: string, url: string) => {
      const player = audio.current
      if (!player) return
      if (idRef.current === id) {
        if (player.paused) void player.play().catch(() => undefined)
        else player.pause()
        return
      }
      idRef.current = id
      clock.set(0)
      setState({ id, playing: false, duration: 0, failedId: null })
      player.src = url
      void player.play().catch(() => undefined)
    },
    [clock],
  )

  /** Stops whatever plays (the language or the voice changed, a clip was skipped or its text changed). */
  const stop = useCallback(() => {
    const player = audio.current
    idRef.current = null
    if (player) {
      player.pause()
      player.removeAttribute("src")
      player.load()
    }
    clock.set(0)
    setState(IDLE)
  }, [clock])

  /** Moves the clip in the player to a time. */
  const seek = useCallback(
    (seconds: number) => {
      const player = audio.current
      if (!player || idRef.current === null) return
      player.currentTime = seconds
      clock.set(seconds)
    },
    [clock],
  )

  /** The clip in the player now (read in handlers, so they don't change while it plays). */
  const currentId = useCallback(() => idRef.current, [])

  return { audioRef: setElement, state, clock: clock as ClipClock, toggle, seek, stop, currentId }
}
