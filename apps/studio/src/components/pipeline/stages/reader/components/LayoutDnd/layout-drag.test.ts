import { describe, expect, it } from "vitest"
import { resolveReaderUiLayout } from "@adt/types"
import { currentZone, destinationIndex, isLayoutDrag, layoutDragData, layoutForDrop } from "./layout-drag"

describe("layout drag", () => {
  it("moves the dock to the edge it is dropped on", () => {
    expect(layoutForDrop("dock", "left")).toEqual({ dock_position: "left" })
  })

  it("turns panels into a drawer on a side and back into a popover when floating", () => {
    expect(layoutForDrop("panel", "right")).toEqual({ panel_style: "drawer", panel_side: "right" })
    expect(layoutForDrop("panel", "floating")).toEqual({ panel_style: "popover" })
  })

  it("reports the zone the current layout occupies", () => {
    const layout = resolveReaderUiLayout({ dock_position: "top", panel_style: "drawer", panel_side: "right" })
    expect(currentZone("dock", layout)).toBe("top")
    expect(currentZone("panel", layout)).toBe("right")
    expect(currentZone("panel", resolveReaderUiLayout({}))).toBe("floating")
  })

  it("recognises only its own drag data", () => {
    expect(isLayoutDrag(layoutDragData("panel"))).toBe(true)
    expect(isLayoutDrag({ type: "card", kind: "panel" })).toBe(false)
  })
})

describe("toolbar reorder destination", () => {
  it("lands before or after the target depending on the edge", () => {
    expect(destinationIndex(0, 2, "bottom")).toBe(2)
    expect(destinationIndex(0, 2, "top")).toBe(1)
    expect(destinationIndex(3, 1, "top")).toBe(1)
    expect(destinationIndex(3, 1, "bottom")).toBe(2)
    expect(destinationIndex(2, 2, "top")).toBe(2)
  })
})
