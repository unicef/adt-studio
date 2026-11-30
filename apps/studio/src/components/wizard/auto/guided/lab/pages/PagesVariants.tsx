import type { ComponentType } from "react"
import type { PagesProps } from "../LabContext"
import { GridPicker } from "./GridPicker"
import { PresetsPicker } from "./PresetsPicker"
import { StripPicker } from "./StripPicker"

export const PAGES_VARIANTS = [
  { value: "now", label: "Now" },
  { value: "grid", label: "A · Grid" },
  { value: "strip", label: "B · Filmstrip" },
  { value: "presets", label: "C · Presets" },
] as const

export const PICKERS: Record<string, ComponentType<PagesProps>> = { grid: GridPicker, strip: StripPicker, presets: PresetsPicker }
