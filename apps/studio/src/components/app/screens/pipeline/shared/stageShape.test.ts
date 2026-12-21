import { describe, expect, it } from "vitest"
import { stageShape, type StageShapeInput, type StageTraits } from "./stageShape"

/**
 * The stages' traits as `stageTraits` reads them from the stage tables (landings, results skeletons, picked chrome,
 * old grid, output queries). Spelled out here: those tables live in component modules the root test config can't
 * load (Lingui macros).
 */
const PBP = ["captions", "quizzes", "glossary", "toc", "easy-read", "translate", "speech", "sign-language"]
const stageTraits = (slug: string): StageTraits => ({
  alwaysLanding: slug === "sign-language",
  landing: true,
  nothingState: !["sign-language", "validation"].includes(slug),
  resultsSkeleton: PBP.includes(slug) || slug === "validation",
  pageByPage: PBP.includes(slug),
  pickedChrome: true,
  oldGrid: slug === "extract" || slug === "sectioning",
  idleResults: ["easy-read", "translate", "speech", "validation", "quizzes"].includes(slug),
})

const shape = (slug: string, input: Partial<StageShapeInput>) =>
  stageShape(stageTraits(slug), { state: null, output: "unknown", pageOpen: false, resultsview: "page", ...input })

const SLUGS = ["extract", "sectioning", "captions", "quizzes", "glossary", "toc", "easy-read", "translate", "speech", "sign-language", "validation"]
const IDLE_RESULTS = ["easy-read", "translate", "speech", "validation", "quizzes"]
const STATES = [null, "idle", "queued", "running", "done", "error"]
const OUTPUTS = ["results", "empty", "unknown"] as const
const SEEN = [null, "results", "empty"] as const

describe("stageShape", () => {
  it("not run opens on the landing; stages that can be idle with results wait for their output", () => {
    for (const slug of SLUGS) {
      const expected = IDLE_RESULTS.includes(slug) ? "neutral" : "landing"
      if (slug === "sign-language") continue
      for (const state of ["idle", "queued"]) expect(shape(slug, { state }), slug).toBe(expected)
    }
    expect(shape("speech", { state: "idle", output: "empty" })).toBe("landing")
    expect(shape("speech", { state: "idle", output: "results" })).toBe("page-by-page")
    expect(shape("speech", { state: "idle", lastSeen: "results" })).toBe("page-by-page")
    // Not run, but it showed results last time (questions kept from an earlier run): the results frame, not the landing.
    expect(shape("quizzes", { state: "idle", lastSeen: "results" })).toBe("page-by-page")
    expect(shape("quizzes", { state: "idle", lastSeen: "empty" })).toBe("landing")
    // First visit: its questions fetched (the status reads idle either way) decide.
    expect(shape("quizzes", { state: "idle", output: "results" })).toBe("page-by-page")
    expect(shape("quizzes", { state: "idle", output: "empty" })).toBe("landing")
  })

  it("output in the cache opens on the results frame, running or not", () => {
    for (const state of STATES) {
      expect(shape("captions", { state, output: "results" })).toBe("page-by-page")
      expect(shape("speech", { state, output: "results" })).toBe("page-by-page")
      expect(shape("glossary", { state, output: "results" })).toBe("page-by-page")
      expect(shape("validation", { state, output: "results" })).toBe("results")
      expect(shape("extract", { state, output: "results" })).toBe("oldgrid")
      expect(shape("sectioning", { state, output: "results" })).toBe("oldgrid")
    }
  })

  it("done with the output not cached yet opens on the results frame", () => {
    expect(shape("captions", { state: "done" })).toBe("page-by-page")
    expect(shape("extract", { state: "done" })).toBe("oldgrid")
    expect(shape("sectioning", { state: "done", lastSeen: "results" })).toBe("oldgrid")
  })

  it("a first run, a failed run that saved nothing and a run that found nothing open on the landing", () => {
    expect(shape("captions", { state: "running", output: "empty" })).toBe("landing")
    expect(shape("captions", { state: "error", output: "empty" })).toBe("landing")
    expect(shape("glossary", { state: "done", output: "empty" })).toBe("landing")
    // …also before the output is fetched, when the stage was last seen empty.
    expect(shape("glossary", { state: "done", lastSeen: "empty" })).toBe("landing")
    expect(shape("toc", { state: "running", lastSeen: "empty" })).toBe("landing")
  })

  it("a re-run of a stage with results opens on its results frame, not the landing", () => {
    expect(shape("glossary", { state: "running", lastSeen: "results" })).toBe("page-by-page")
    expect(shape("captions", { state: "running", output: "results" })).toBe("page-by-page")
  })

  it("nothing known opens on the neutral frame, never a guess", () => {
    for (const slug of SLUGS.filter((slug) => slug !== "sign-language")) {
      for (const lastSeen of SEEN) expect(shape(slug, { state: null, lastSeen }), slug).toBe("neutral")
      expect(shape(slug, { state: "running" }), slug).toBe("neutral")
      expect(shape(slug, { state: "error" }), slug).toBe("neutral")
    }
  })

  it("sign language opens on its landing, or on its videos once it has some", () => {
    for (const state of STATES) for (const output of OUTPUTS.filter((output) => output !== "results")) expect(shape("sign-language", { state, output })).toBe("landing")
    // Its videos screen once it has videos: cached, or seen the last time it was open (and not known empty now).
    expect(shape("sign-language", { state: "idle", output: "results" })).toBe("page-by-page")
    expect(shape("sign-language", { state: null, output: "unknown", lastSeen: "results" })).toBe("page-by-page")
    expect(shape("sign-language", { state: "idle", output: "empty", lastSeen: "results" })).toBe("landing")
    expect(shape("sign-language", { state: "idle", output: "unknown", lastSeen: "empty" })).toBe("landing")
  })

  it("a page open, or the classic results view, opens on the rail frame", () => {
    expect(shape("captions", { state: "done", output: "results", pageOpen: true })).toBe("rail")
    expect(shape("extract", { state: "done", output: "results", pageOpen: true })).toBe("oldgrid")
    expect(shape("speech", { state: "done", output: "results", resultsview: "current" })).toBe("rail")
  })

  it("learning the output only ever settles a neutral frame or confirms the guess (one placeholder)", () => {
    for (const slug of SLUGS)
      for (const state of STATES)
        for (const lastSeen of SEEN) {
          const before = shape(slug, { state, lastSeen })
          if (before === "neutral") continue
          // Only the idle-with-results stages have their output cached; for the others idle means not run.
          if ((state === "idle" || state === "queued") && !IDLE_RESULTS.includes(slug)) continue
          // The guess made from the last visit is right when the output matches what was seen.
          if (lastSeen) expect(shape(slug, { state, lastSeen, output: lastSeen }), `${slug} ${state} ${lastSeen}`).toBe(before)
        }
  })

  // Board card 10 (user 21 Dec): `adt.stage-output.*` is a cache only. Once the live output is known, the remembered
  // visit never decides what shows, so stale memory can't keep a landing over new results or results over nothing.
  it("lets the live output win over the remembered last visit, for every stage and state", () => {
    for (const slug of SLUGS)
      for (const state of STATES)
        for (const output of ["results", "empty"] as const) {
          const live = shape(slug, { state, output })
          for (const lastSeen of SEEN) expect(shape(slug, { state, output, lastSeen }), `${slug} ${state} ${output} ${lastSeen}`).toBe(live)
        }
  })
})
