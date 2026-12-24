import { STEP_VIEWS, type StepFrame } from "./steps"
import { findDockEntry, type DockSlug } from "./shared/plugins"
import { usePipelineNavigation } from "./shared/usePipelineNavigation"
import { usePipelineState } from "./shared/usePipelineState"
import { isStageNotNeeded } from "./shared/notNeeded"
import { StepEmpty } from "./steps/shared/StepShell"
import { NotNeededStep } from "./steps/shared/NotNeededStep"
import { RestoreLock } from "./steps/shared/RestoreLock"
import { isHiddenByJourney, useScenario } from "@/components/app/lab/simulate"
import { FloatingSaveProvider } from "@/components/pipeline/components/floating-save"
import { UnsavedChangesGuard } from "@/components/pipeline/components/UnsavedChangesGuard"

export interface StepScreenProps {
  label: string
  slug: DockSlug
}

export function StepScreen({ label, slug }: StepScreenProps) {
  const state = usePipelineState(label)
  const nav = usePipelineNavigation(label)
  const entry = findDockEntry(slug)
  useScenario()

  if (!entry) return null

  const frame: StepFrame = {
    foundations: state.foundations,
    plugins: state.plugins,
    onBack: nav.openWorkspace,
    onOpenPlugin: nav.openStep,
    onOpenSettings: nav.openStepSettings,
    onOpenPreview: nav.openPreview,
    onOpenPreviewHref: nav.openPreviewHref,
    extractDone: state.extractDone,
    hasSections: state.hasSections,
    sectionCount: state.sectionCount,
  }
  const StepView = STEP_VIEWS[slug]

  return (
    <FloatingSaveProvider key={`${label}:${slug}`} barClassName="bottom-27">
      <UnsavedChangesGuard />
      {isStageNotNeeded(state.book, slug) ? (
        <NotNeededStep label={label} plugin={entry} pages={state.pages} frame={frame} />
      ) : isHiddenByJourney(slug) ? (
        <StepEmpty label={label} plugin={entry} pages={state.pages} frame={frame} />
      ) : (
        <RestoreLock scope={`${label}:${slug}`}>
          <StepView label={label} plugin={entry} pages={state.pages} frame={frame} />
        </RestoreLock>
      )}
    </FloatingSaveProvider>
  )
}
