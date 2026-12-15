// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { Face, LIVE, type LiveChar } from "./face"

const svgOf = () => document.createElementNS("http://www.w3.org/2000/svg", "svg")

describe("Face options", () => {
  it("draws dark glasses over closed eyes", () => {
    const svg = svgOf()
    const tint = "rgba(29,26,25,.95)"
    const ch: LiveChar = { ...LIVE.rocker, eyesClosed: true, specs: { kind: "round", color: "#c9a24a", tint } }
    new Face(svg, ch)
    const lenses = [...svg.querySelectorAll("circle")].filter((c) => c.getAttribute("fill") === tint)
    expect(lenses).toHaveLength(2)
    expect(lenses.every((l) => l.getAttribute("stroke") === "#c9a24a")).toBe(true)
  })

  it("draws no glasses for a character without them", () => {
    const svg = svgOf()
    new Face(svg, LIVE.rocker)
    expect(svg.querySelectorAll("circle[stroke='#c9a24a']")).toHaveLength(0)
  })

  it("moves the Sensei's beard and moustache down with his lowered mouth", () => {
    const svg = svgOf()
    new Face(svg, LIVE.karateka)
    const moved = [...svg.querySelectorAll("g")].filter((g) => g.getAttribute("transform") === "translate(0 18)")
    expect(moved).toHaveLength(2)
  })
})
