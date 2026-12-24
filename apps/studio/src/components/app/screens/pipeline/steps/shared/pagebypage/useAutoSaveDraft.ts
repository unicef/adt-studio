import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react"

/**
 * The typing of a text that saves by itself: leaving the box saves, Esc drops the typing (and is let through when
 * nothing was typed), ⌘/Ctrl+Enter saves by leaving the box. `box` goes on the textarea.
 */
export function useAutoSaveDraft(value: string, onCommit: (next: string) => void) {
  const [draft, setDraft] = useState(value)
  const [focused, setFocused] = useState(false)
  const ref = useRef<HTMLTextAreaElement>(null)
  // The saved text when the box was left with a new one. It takes a moment to change: the typed one stays until then.
  const replaced = useRef<string | null>(null)
  // The saved text changes (another box, a rerun, Undo): follow it unless the person is typing here.
  useEffect(() => {
    if (focused) return
    const follow = () => {
      replaced.current = null
      setDraft(value)
    }
    if (replaced.current !== value) return follow()
    const timer = setTimeout(follow, 100)
    return () => clearTimeout(timer)
  }, [value, focused])
  const box = {
    ref,
    value: draft,
    onChange: (event: ChangeEvent<HTMLTextAreaElement>) => setDraft(event.target.value),
    onFocus: () => setFocused(true),
    onBlur: () => {
      setFocused(false)
      if (draft === value) return
      replaced.current = value
      onCommit(draft)
    },
    onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === "Escape" && draft !== value) {
        event.preventDefault()
        event.stopPropagation()
        setDraft(value)
        return
      }
      if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault()
        ref.current?.blur()
      }
    },
  }
  return { focused, changed: draft !== value, box }
}
