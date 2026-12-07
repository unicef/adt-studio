import type { ReaderSize, ReaderSizeValue } from "@adt/types"

export interface SizeScale {
  presets: Record<ReaderSize, number>
  unit: "%" | "px"
  min: number
  max: number
}

export function formatSize(value: ReaderSizeValue | undefined, scale: SizeScale): string {
  const number = typeof value === "number" ? value : scale.presets[value ?? "md"]
  return `${number}${scale.unit}`
}

export function parseSize(text: string, scale: SizeScale): ReaderSizeValue | null {
  const raw = text.trim().replace(/\s*(%|px)$/i, "").replace(",", ".")
  if (raw === "") return null
  const number = Math.round(Number(raw))
  if (!Number.isFinite(number) || number < scale.min || number > scale.max) return null
  const preset = (Object.keys(scale.presets) as ReaderSize[]).find((key) => scale.presets[key] === number)
  return preset ?? number
}
