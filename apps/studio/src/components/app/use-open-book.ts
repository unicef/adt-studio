import { useCallback } from "react"
import { useNavigate } from "@tanstack/react-router"
import { getPipelineUi, type PipelineUi } from "@/hooks/use-pipeline-ui"
import { isDockSlug } from "@/components/app/screens/pipeline/shared/dockSlugs"
import { openPartsWindow } from "@/components/app/screens/pipeline/parts/partsWindow"
import { isStepSettingsSlug } from "@/components/app/screens/pipeline/settings/slugs"

const WORKSPACE_STEPS: ReadonlySet<string> = new Set(["book", "storyboard"])

export function hasNewPipelineScreen(step: string): boolean {
  return (
    WORKSPACE_STEPS.has(step) ||
    step === "preview" ||
    step === "publish" ||
    step === "export" ||
    isDockSlug(step) ||
    isStepSettingsSlug(step)
  )
}

/** Where a book's step opens: the new pipeline's screen, or the classic one when the user picked it or has only that. */
export function bookRoute(label: string, step = "book", ui: PipelineUi = getPipelineUi()) {
  if (ui === "classic" || !hasNewPipelineScreen(step)) return { to: "/books/$label/$step", params: { label, step } } as const
  if (WORKSPACE_STEPS.has(step)) return { to: "/pipeline/$label", params: { label } } as const
  if (step === "preview") return { to: "/pipeline/$label/preview", params: { label }, search: {} } as const
  if (step === "publish") return { to: "/pipeline/$label/sharing", params: { label }, search: {} } as const
  // The Export window, over the book.
  if (step === "export") return { to: "/pipeline/$label/export", params: { label } } as const
  return { to: "/pipeline/$label/$step", params: { label, step } } as const
}

/** The book's Sharing screen on one of its tabs; the classic one opens on its own first tab. */
export function sharingRoute(label: string, tab: "comments" | "readers", ui: PipelineUi = getPipelineUi()) {
  const route = bookRoute(label, "publish", ui)
  return route.to === "/pipeline/$label/sharing" ? { ...route, search: { tab } } : route
}

export function useOpenBook(): (label: string, step?: string) => void {
  const navigate = useNavigate()
  return useCallback((label: string, step?: string) => void navigate(bookRoute(label, step)), [navigate])
}

/** Opens a book where its parts are exported and merged: with the Split & merge window, or on the classic page's panel. */
export function useOpenBookParts(): (label: string) => void {
  const openBook = useOpenBook()
  return useCallback(
    (label: string) => {
      if (getPipelineUi() === "classic") focusClassicPartsPanel(label)
      else openPartsWindow(label)
      openBook(label)
    },
    [openBook],
  )
}

/** The classic overview scrolls to its Split & merge panel once. */
export function focusClassicPartsPanel(label: string) {
  window.sessionStorage.setItem("adt:focus-parts", label)
}
