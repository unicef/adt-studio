import { useCallback, useEffect, useRef, useState } from "react"
import { useLingui } from "@lingui/react/macro"
import { toast } from "@/components/ui/sonner"

const UNDO_FOR_MS = 6000
/** A closed message fades for a moment with its Undo still under the pointer: the delete waits for that too. */
const FADE_MS = 400

const messageId = (videoId: string) => `sign-remove-${videoId}`

/**
 * Remove with Undo for sign language videos. Deleting a video deletes its file, so the delete waits for the message
 * that offers Undo: the card goes away at once, and the video is deleted when the message closes. There is no second
 * clock, so while the message stays (the pointer resting on it), so does the video. Leaving the step deletes what is
 * still waiting and takes its message away, so Undo is never offered for a video that is gone.
 */
export function useDeferredRemove(remove: (videoId: string, onError: () => void) => void) {
  const { t } = useLingui()
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  /** What waits to be deleted, with the timer of its closed message (null while the message is open). */
  const waiting = useRef(new Map<string, number | null>())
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

  /** Takes it off the list; false when it was no longer waiting. */
  const settle = useCallback((videoId: string) => {
    window.clearTimeout(waiting.current.get(videoId) ?? undefined)
    return waiting.current.delete(videoId)
  }, [])

  const closed = useCallback(
    (videoId: string) => {
      if (waiting.current.get(videoId) !== null) return
      waiting.current.set(
        videoId,
        window.setTimeout(() => {
          // The card stays away until the list drops the video; a failed delete brings it back.
          if (settle(videoId)) removeRef.current(videoId, () => show(videoId))
        }, FADE_MS),
      )
    },
    [settle, show],
  )

  const request = useCallback(
    (videoId: string, name: string) => {
      if (waiting.current.has(videoId)) return
      setHidden((current) => new Set(current).add(videoId))
      waiting.current.set(videoId, null)
      toast(t`“${name}” removed`, {
        id: messageId(videoId),
        duration: UNDO_FOR_MS,
        action: { label: t`Undo`, onClick: () => settle(videoId) && show(videoId) },
        onAutoClose: () => closed(videoId),
        onDismiss: () => closed(videoId),
      })
    },
    [closed, settle, show, t],
  )

  // Leaving the step: what still waits is deleted now.
  useEffect(() => {
    const left = waiting.current
    return () => {
      for (const videoId of [...left.keys()]) {
        settle(videoId)
        toast.dismiss(messageId(videoId))
        removeRef.current(videoId, () => undefined)
      }
    }
  }, [settle])

  return { hidden, request }
}
