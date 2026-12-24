import { useCallback } from "react"
import { useNavigate } from "@tanstack/react-router"
import { getPipelineUi, type PipelineUi } from "@/hooks/use-pipeline-ui"
import { isDockSlug } from "@/components/app/screens/pipeline/shared/dockSlugs"
import { isStepSettingsSlug } from "@/components/app/screens/pipeline/settings/slugs"

const WORKSPACE_STEPS: ReadonlySet<string> = new Set(["book", "storyboard"])

export function hasNewPipelineScreen(step: string): boolean {
  return (
    WORKSPACE_STEPS.has(step) ||
    step === "preview" ||
    isDockSlug(step) ||
    isStepSettingsSlug(step)
  )
}

/** Where a book's step opens: the new pipeline's screen, or the classic one when the user picked it or has only that. */
export function bookRoute(label: string, step = "book", ui: PipelineUi = getPipelineUi()) {
  if (ui === "classic" || !hasNewPipelineScreen(step)) return { to: "/books/$label/$step", params: { label, step } } as const
  if (WORKSPACE_STEPS.has(step)) return { to: "/pipeline/$label", params: { label } } as const
  if (step === "preview") return { to: "/pipeline/$label/preview", params: { label }, search: {} } as const
  return { to: "/pipeline/$label/$step", params: { label, step } } as const
}

export function useOpenBook(): (label: string, step?: string) => void {
  const navigate = useNavigate()
  return useCallback((label: string, step?: string) => void navigate(bookRoute(label, step)), [navigate])
}
