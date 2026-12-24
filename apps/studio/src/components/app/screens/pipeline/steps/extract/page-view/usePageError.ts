import { useState } from "react"

export interface PageError {
  message: string
  dismiss: () => void
}

/** The page's error until it is dismissed. The next try clears it at the source, so the same error shows again. */
export function usePageError(message: string | null): PageError | null {
  const [dismissed, setDismissed] = useState<string | null>(null)
  if (message === null && dismissed !== null) setDismissed(null)
  return message && message !== dismissed ? { message, dismiss: () => setDismissed(message) } : null
}
