import { useCallback, useEffect, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { toast } from "@/components/ui/sonner"

const UNDO_FOR_MS = 6000

/**
 * Remove with Undo for sign language videos. Deleting a video deletes its file, so the delete waits: the card
 * goes away at once and a toast offers Undo for six seconds; only then is the video deleted. Leaving the screen
 * deletes what is still waiting (so a removal never comes back by itself).
 */
export function useDeferredRemove(remove: (videoId: string, onError: () => void) => void) {
  const { t } = useLingui()
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const timers = useRef(new Map<string, number>())
  const removeRef = useRef(remove)
  removeRef.current = remove

  const show = useCallback((videoId: string) => {
    setHidden((current) => {
      if (!current.has(videoId)) return current
      const next = new Set(current)
      next.delete(videoId)
      return next
    })
  }, [])

  const commit = useCallback(
    (videoId: string) => {
      const timer = timers.current.get(videoId)
      if (timer === undefined) return
      window.clearTimeout(timer)
      timers.current.delete(videoId)
      // The card stays away until the list drops the video; a failed delete brings it back.
      removeRef.current(videoId, () => show(videoId))
    },
    [show],
  )

  const undo = useCallback(
    (videoId: string) => {
      const timer = timers.current.get(videoId)
      if (timer === undefined) return
      window.clearTimeout(timer)
      timers.current.delete(videoId)
      show(videoId)
    },
    [show],
  )

  const request = useCallback(
    (videoId: string, name: string) => {
      if (timers.current.has(videoId)) return
      setHidden((current) => new Set(current).add(videoId))
      timers.current.set(
        videoId,
        window.setTimeout(() => commit(videoId), UNDO_FOR_MS),
      )
      toast(t`“${name}” removed`, {
        id: `sign-remove-${videoId}`,
        duration: UNDO_FOR_MS,
        action: { label: t`Undo`, onClick: () => undo(videoId) },
      })
    },
    [commit, undo, t],
  )

  // Leaving the screen: what still waits is deleted now.
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const [videoId, timer] of pending) {
        window.clearTimeout(timer)
        removeRef.current(videoId, () => undefined)
      }
      pending.clear()
    }
  }, [])

  return { hidden, request }
}
