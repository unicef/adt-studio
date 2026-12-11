import type { StageResultsDef } from "./types"

/** The Review desk: list and pane columns per layout (results design §3.1). Shared by the screen and its skeleton. */
export function deskColumns(layout: StageResultsDef<unknown>["layout"]): string {
  return layout === "cards"
    ? "minmax(0,1fr) clamp(340px,30cqw,1040px)"
    : layout === "pairs"
      ? "clamp(520px,56cqw,1400px) minmax(0,1fr)"
      : "clamp(440px,46cqw,1100px) minmax(0,1fr)"
}
