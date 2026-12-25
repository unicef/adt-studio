/**
 * Keeps the page at the text size the person reading chose (SPEC-0028).
 *
 * The pass itself lives in `lib/text-scale.ts`. This module decides which size
 * applies: 100 in a fixed-layout book and in an embedded section preview,
 * whatever is stored, and the stored choice everywhere else.
 *
 * Two callers:
 *  - `initializePageContent` (boot and every in-place page turn) calls
 *    `syncTextSize` with `remeasure`, in the task that reveals the content;
 *  - `useTextSizeSync`, mounted once from `ChromeRoot`, follows the setting.
 */
import { getDefaultStore, useAtomValue } from "jotai"
import { useLayoutEffect } from "react"
import { createTextScale, type TextScale, type TextSize } from "@/features/settings/lib/text-scale"
import { appConfigAtom } from "@/shared/state/config.atoms"
import { pageEpochAtom } from "@/features/navigation/state/nav.atoms"
import { embedModeAtom, textSizeAtom } from "@/shared/state/ui.atoms"

type Store = ReturnType<typeof getDefaultStore>

let pageTextScale: TextScale | null = null

/** The one pass of this document. Replaceable so tests can watch it. */
export function getTextScale(): TextScale {
  return (pageTextScale ??= createTextScale())
}
export function setTextScaleForTests(scale: TextScale | null): void {
  pageTextScale = scale
}

/** The size this book is shown at. */
export function effectiveTextSize(store: Store = getDefaultStore()): TextSize {
  if (store.get(appConfigAtom).fixedLayout === true) return 100
  if (store.get(embedModeAtom)) return 100
  return store.get(textSizeAtom)
}

export function syncTextSize(
  store: Store = getDefaultStore(),
  options: { remeasure?: boolean } = {},
): void {
  if (typeof document === "undefined") return
  const scale = getTextScale()
  const size = effectiveTextSize(store)
  if (scale.size !== size) scale.apply(size)
  else if (options.remeasure) scale.refresh()
}

export function useTextSizeSync(): void {
  const size = useAtomValue(textSizeAtom)
  const fixedLayout = useAtomValue(appConfigAtom).fixedLayout === true
  const embed = useAtomValue(embedModeAtom)
  // 0 until the first page is bound: before that the book's configuration is
  // not known, and the content is still hidden.
  const booted = useAtomValue(pageEpochAtom) > 0

  useLayoutEffect(() => {
    if (!booted) return
    syncTextSize()
  }, [size, fixedLayout, embed, booted])
}
