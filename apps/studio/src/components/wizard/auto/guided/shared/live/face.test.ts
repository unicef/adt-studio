// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { Face, LIVE, type LiveChar } from "./face"

const svgOf = () => document.createElementNS("http://www.w3.org/2000/svg", "svg")

describe("Face options", () => {
  it("AC-12: draws dark glasses over closed eyes", () => {
    const svg = svgOf()
    const tint = "rgba(29,26,25,.95)"
    const ch: LiveChar = { ...LIVE.rocker, eyesClosed: true, specs: { kind: "round", color: "#c9a24a", tint } }
    new Face(svg, ch)
    const lenses = [...svg.querySelectorAll("circle")].filter((c) => c.getAttribute("fill") === tint)
    expect(lenses).toHaveLength(2)
    expect(lenses.every((l) => l.getAttribute("stroke") === "#c9a24a")).toBe(true)
  })

  it("AC-12: adds the wire glasses only when the character has specs", () => {
    const plain = svgOf()
    new Face(plain, LIVE.rocker)
    const withSpecs = svgOf()
    new Face(withSpecs, { ...LIVE.rocker, specs: { kind: "round", color: "#c9a24a" } })
    // Two round lenses more, and nothing else in the plain face is drawn in the wire colour.
    expect(withSpecs.querySelectorAll("circle").length - plain.querySelectorAll("circle").length).toBe(2)
    expect(plain.querySelectorAll("[stroke='#c9a24a']")).toHaveLength(0)
  })

  it("AC-12: moves the Sensei's beard and moustache down with his lowered mouth", () => {
    const svg = svgOf()
    new Face(svg, LIVE.sensei)
    const moved = [...svg.querySelectorAll("g")].filter((g) => g.getAttribute("transform") === "translate(0 18)")
    expect(moved).toHaveLength(2)
  })
})
