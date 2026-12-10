import { createContext, useContext } from "react"

/** The stage slug of the not-run screen on show, for canvases that don't get it as a prop. */
export const LandingStageContext = createContext<string | null>(null)

export const useLandingStage = () => useContext(LandingStageContext)
