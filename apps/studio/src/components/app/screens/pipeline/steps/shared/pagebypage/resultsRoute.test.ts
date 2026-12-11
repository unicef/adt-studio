import { describe, expect, it } from "vitest"
import { pageByPageRoute } from "./resultsRoute"

const base = { busy: false, loading: false, hasOutput: false, shape: "page-by-page" as const }

describe("pageByPageRoute", () => {
  it("shows the landing when the whole step found nothing", () => {
    expect(pageByPageRoute(base)).toBe("landing")
  })
  it("keeps the page-by-page frame when some pages have results (an empty page stays per page)", () => {
    expect(pageByPageRoute({ ...base, hasOutput: true })).toBe("pages")
  })
  it("shows the frame's own skeleton while the results load, when the stage opens on its results", () => {
    expect(pageByPageRoute({ ...base, loading: true })).toBe("pages")
  })
  it("leaves loading to the landing frame when the stage opens on its landing or on the neutral frame", () => {
    expect(pageByPageRoute({ ...base, loading: true, shape: "landing" })).toBe("landing")
    expect(pageByPageRoute({ ...base, loading: true, shape: "neutral" })).toBe("landing")
  })
  it("leaves a first run with nothing saved yet to the landing's run view", () => {
    expect(pageByPageRoute({ ...base, busy: true })).toBe("landing")
  })
  it("a re-run of a stage with results keeps the results frame while they load (busy does not win over loading)", () => {
    expect(pageByPageRoute({ ...base, busy: true, loading: true })).toBe("pages")
  })
  it("a run view held after its end stays on the landing", () => {
    expect(pageByPageRoute({ ...base, held: true, loading: true, hasOutput: true })).toBe("landing")
  })
})
