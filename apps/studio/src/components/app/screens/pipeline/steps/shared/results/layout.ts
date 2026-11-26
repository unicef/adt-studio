import type { GridGeometry } from "./ResultList"
import type { StageResultsDef } from "./types"

/** A (Review desk): list and pane columns per layout (results design §3.1). Shared by the screen and its skeleton. */
export function deskColumns(layout: StageResultsDef<unknown>["layout"]): string {
  return layout === "cards" || layout === "tiles"
    ? "minmax(0,1fr) clamp(340px,30cqw,1040px)"
    : layout === "pairs"
      ? "clamp(520px,56cqw,1400px) minmax(0,1fr)"
      : "clamp(440px,46cqw,1100px) minmax(0,1fr)"
}

/** B's open cards grow to fill a big screen when there are few (RV02). */
export function openGrid(grid: GridGeometry | undefined): GridGeometry | undefined {
  return grid ? { ...grid, grow: grid.grow ?? 2 } : undefined
}
