import { describe, expect, it } from "vitest"
import { pageByPageRoute } from "./resultsRoute"

describe("pageByPageRoute", () => {
  it("shows the landing when the whole step found nothing", () => {
    expect(pageByPageRoute({ busy: false, loading: false, hasOutput: false })).toBe("landing")
  })
  it("keeps the page-by-page frame when some pages have results (an empty page stays per page)", () => {
    expect(pageByPageRoute({ busy: false, loading: false, hasOutput: true })).toBe("pages")
  })
  it("shows the frame's own skeleton while the results load", () => {
    expect(pageByPageRoute({ busy: false, loading: true, hasOutput: false })).toBe("pages")
  })
  it("leaves a first run with nothing saved yet to the landing's run view", () => {
    expect(pageByPageRoute({ busy: true, loading: false, hasOutput: false })).toBe("landing")
    expect(pageByPageRoute({ busy: true, loading: true, hasOutput: true })).toBe("landing")
  })
})
