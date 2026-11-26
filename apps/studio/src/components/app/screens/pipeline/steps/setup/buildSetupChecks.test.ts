import { describe, expect, it } from "vitest"
import { buildSetupChecks, type SetupChecksInput } from "./buildSetupChecks"

const input: SetupChecksInput = {
  spreads: [{ lead: 6, pageId: "pg006", pageNumber: 6, done: false }],
  pictures: [
    { key: "pg003/b", pageId: "pg003", pageNumber: 3, number: 2, tier: "look", done: false },
    { key: "pg001/a", pageId: "pg001", pageNumber: 1, number: 2, tier: "needed", done: false },
    { key: "pg002/x", pageId: "pg002", pageNumber: 2, number: 1, tier: "right", done: false },
  ],
  textPages: [{ pageId: "pg001", pageNumber: 1, done: false }],
  parts: null,
}

describe("buildSetupChecks", () => {
  it("orders spreads, pictures (needed first), text, parts; right-tier pictures are not checks", () => {
    const result = buildSetupChecks(input)
    expect(result.checks.map((check) => check.id)).toEqual(["spreads:6", "pictures:pg001/a", "pictures:pg003/b", "text:pg001"])
    expect(result.count("extract")).toEqual({ open: 4, total: 4 })
    expect(result.byLens.pictures).toEqual({ open: 2, total: 2 })
  })

  it("walks the open checks after the current one, wrapping, and skips done ones", () => {
    const result = buildSetupChecks({ ...input, pictures: input.pictures?.map((picture) => (picture.key === "pg001/a" ? { ...picture, done: true } : picture)) ?? null })
    expect(result.nextOpen()?.id).toBe("spreads:6")
    expect(result.nextOpen("spreads:6")?.id).toBe("pictures:pg003/b")
    expect(result.nextOpen("text:pg001")?.id).toBe("spreads:6")
    expect(result.count()).toEqual({ open: 3, total: 4 })
  })

  it("keeps picture checks out while the pictures are being looked at", () => {
    const result = buildSetupChecks({ ...input, pictures: null })
    expect(result.picturesPending).toBe(true)
    expect(result.byLens.pictures.total).toBe(0)
  })

  it("adds Sectioning's part checks after Extract's and counts per stage", () => {
    const result = buildSetupChecks({ ...input, parts: [{ pageId: "pg004", pageNumber: 4, done: false }] })
    expect(result.checks.at(-1)?.id).toBe("parts:pg004")
    expect(result.count("sectioning")).toEqual({ open: 1, total: 1 })
    expect(result.nextOpen(null, "sectioning")?.id).toBe("parts:pg004")
  })

  it("returns null when nothing is open", () => {
    const result = buildSetupChecks({ spreads: [], pictures: [], textPages: [], parts: [] })
    expect(result.nextOpen()).toBeNull()
  })
})
