import { describe, expect, it } from "vitest"
import { nextFocus } from "./runFocus"

const order = ["p1", "p2", "p3", "p4"]

describe("nextFocus", () => {
  it("takes the first look as the baseline, not as arrivals", () => {
    const first = nextFocus(null, new Set(["p1"]), order, 0, 2500)
    expect(first.focusKey).toBeNull()
    expect(first.arrivals.size).toBe(0)
  })

  it("focuses the last arrival in book order", () => {
    const base = nextFocus(null, new Set(), order, 0, 2500)
    const next = nextFocus(base, new Set(["p2", "p3"]), order, 3000, 2500)
    expect(next.focusKey).toBe("p3")
    expect([...next.arrivals.keys()]).toEqual(["p2", "p3"])
  })

  it("waits for the dwell; a newer arrival replaces the waiting one", () => {
    let state = nextFocus(null, new Set(), order, 0, 2500)
    state = nextFocus(state, new Set(["p1"]), order, 3000, 2500)
    expect(state.focusKey).toBe("p1")
    state = nextFocus(state, new Set(["p1", "p2"]), order, 4000, 2500)
    expect(state.focusKey).toBe("p1")
    expect(state.pending).toBe("p2")
    state = nextFocus(state, new Set(["p1", "p2", "p4"]), order, 5000, 2500)
    expect(state.pending).toBe("p4")
    state = nextFocus(state, new Set(["p1", "p2", "p4"]), order, 5600, 2500)
    expect(state.focusKey).toBe("p4")
  })

  it("holds while paused", () => {
    let state = nextFocus(null, new Set(), order, 0, 2500)
    state = nextFocus(state, new Set(["p1"]), order, 3000, 2500, true)
    expect(state.focusKey).toBeNull()
    expect(state.pending).toBe("p1")
  })
})
