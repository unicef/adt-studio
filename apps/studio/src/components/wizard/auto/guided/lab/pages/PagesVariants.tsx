import type { ComponentType } from "react"
import type { PagesProps } from "../LabContext"
import { EndsPicker } from "./EndsPicker"
import { RevealPicker } from "./RevealPicker"
import { SheetPicker } from "./SheetPicker"
import { SliderPicker } from "./SliderPicker"

export const PAGES_VARIANTS = [
  { value: "now", label: "Now" },
  { value: "reveal", label: "A · Presets + Show pages" },
  { value: "sheet", label: "B · From–To + viewer" },
  { value: "ends", label: "C · Two ends, look per end" },
  { value: "slider", label: "D · Presets + slider" },
] as const

export const PICKERS: Record<string, ComponentType<PagesProps>> = { reveal: RevealPicker, sheet: SheetPicker, ends: EndsPicker, slider: SliderPicker }
