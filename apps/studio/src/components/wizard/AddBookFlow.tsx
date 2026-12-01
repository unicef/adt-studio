import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { useWizard } from "@/components/wizard/core/WizardProvider"
import { BookCreationWizard } from "@/components/wizard/manual/BookCreationWizard"
import { ModeChoice } from "@/components/wizard/start/ModeChoice"
import { cn } from "@/lib/utils"
import { releasePageThumbs } from "@/components/wizard/core/pdf/usePageThumb"
import { Guided } from "@/components/wizard/auto/guided/Guided"
import { morph } from "@/components/wizard/auto/guided/shared/motion"
import "./core/look.css"

type Mode = "choose" | "auto" | "manual"

// Dev-only design lab (?lab): canned engine answers and the variant toolbar. Loaded on demand and
// only in dev builds: `import.meta.env.DEV` is false in production, so the bundle leaves it out.
const HierarchyLab = import.meta.env.DEV ? lazy(() => import("@/components/wizard/auto/guided/lab/HierarchyLab").then((m) => ({ default: m.HierarchyLab }))) : null
const labOn = () => import.meta.env.DEV && new URLSearchParams(window.location.search).has("lab")
/** Does the lab open on the start screen (`?lab&start=cards|rows`) instead of going straight into the assistant? Read once, when Add Book opens. */
const labStart = () => ["cards", "rows"].includes(new URLSearchParams(window.location.search).get("start") ?? "")

/**
 * Add Book: first the choice between the assistant (Guided, in Beta) and the step-by-step wizard.
 * Guided (auto/guided/) is the four-step flow with one assistant bubble per step, built from Check's
 * screens in `check/` and the parts in `shared/`, on the look in `core/look.css`. Its "Set it up myself" opens
 * the wizard with the PDF (and the setup so far) kept, and the wizard's back returns to Guided; a
 * wizard opened from the choice starts at its presets, and its back returns to the choice.
 * Leaving the choice is a morph (start/start.css): the assistant's option becomes its bubble, the
 * wizard's option grows into the wizard.
 */
export function AddBookFlow() {
  if (HierarchyLab && labOn())
    return (
      <Suspense fallback={null}>
        <HierarchyLab>
          <AddBookFlowInner lab />
        </HierarchyLab>
      </Suspense>
    )
  return <AddBookFlowInner />
}

function AddBookFlowInner({ lab = false }: { lab?: boolean }) {
  const { setPhase, setCurrentStep } = useWizard()
  // The lab jumps straight into Guided, unless its Start control asks for the start screen.
  const skipChoice = lab && !labStart()
  const [mode, setMode] = useState<Mode>(skipChoice ? "auto" : "choose")
  // Guided stays mounted (hidden) under a wizard opened from it, so coming back keeps its state.
  const [guided, setGuided] = useState(skipChoice)
  const [manualFrom, setManualFrom] = useState<"choose" | "auto">("choose")
  // While the wizard's option grows into it, the wizard is the morph's other end (st-grow).
  const [growing, setGrowing] = useState(false)
  // The choice comes in staggered the first time only, not when the wizard's back returns to it.
  const choseOnce = useRef(false)
  // The PDF's pages are drawn from one open document; leaving Add Book releases it.
  useEffect(() => releasePageThumbs, [])

  if (mode === "choose")
    return (
      <ModeChoice
        entrance={!choseOnce.current}
        onAuto={() => {
          choseOnce.current = true
          void morph(() => {
            setGuided(true)
            setMode("auto")
          }, "start")
        }}
        onManual={() => {
          choseOnce.current = true
          void morph(() => {
            setPhase("upload")
            setCurrentStep(0)
            setManualFrom("choose")
            setGrowing(true)
            setMode("manual")
          }, "start").then(() => setGrowing(false))
        }}
      />
    )
  return (
    <>
      {guided && (
        <div className={cn("flex h-full min-h-0 flex-1 flex-col", mode !== "auto" && "hidden")}>
          <Guided
            active={mode === "auto"}
            onManual={() => {
              setPhase("wizard")
              setCurrentStep(0)
              setManualFrom("auto")
              setMode("manual")
            }}
          />
        </div>
      )}
      {mode === "manual" && (
        <div className="flex h-full min-h-0 flex-1 flex-col" style={growing ? { viewTransitionName: "st-grow" } : undefined}>
          <BookCreationWizard
            onBackFromPresets={() => {
              const back = () => {
                setPhase("upload")
                setMode(manualFrom)
              }
              if (manualFrom === "choose") void morph(back)
              else back()
            }}
          />
        </div>
      )}
    </>
  )
}
