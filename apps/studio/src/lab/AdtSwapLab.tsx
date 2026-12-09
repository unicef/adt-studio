/* eslint-disable lingui/no-unlocalized-strings -- dev-only lab chrome, never shipped or translated */
import { DevToolbar, useLabParams, type LabControl } from "./DevToolbar"
import { DEFAULT_SWAP } from "@/components/wizard/auto/guided/shared/AssistantPicker/swap"

/**
 * Dev-only: compare how ADT changes on the personality picker's card when another one is picked.
 * Mounted by AssistantPicker in dev builds only (lazy, so it never reaches the production bundle).
 * Pick tiles (or press Surprise me) to see each one; ←/→ steps the swap, ` hides the bar.
 */
const CONTROLS: LabControl[] = [
  {
    key: "swap",
    label: "ADT change",
    default: DEFAULT_SWAP,
    cycle: true,
    options: [
      { value: "shake", label: "Shake (now)" },
      { value: "pop", label: "Pop" },
      { value: "slide", label: "Slide" },
      { value: "drop", label: "Drop in" },
      { value: "flip", label: "Card flip" },
      { value: "poof", label: "Poof" },
    ],
  },
]

export default function AdtSwapLab() {
  const [values, set] = useLabParams(CONTROLS)
  return <DevToolbar controls={CONTROLS} values={values} onChange={set} note="Pick a tile to see the change" />
}
