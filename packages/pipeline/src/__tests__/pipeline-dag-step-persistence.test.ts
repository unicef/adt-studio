import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createBookStorage } from "@adt/storage"
import type { ProgressEvent, StepName, StepWarning } from "@adt/types"
import { runPipelineDAG, type StepExecutor } from "../dag.js"
import { persistingProgress } from "../pipeline-dag.js"

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-dag-step-persistence-")) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe("the CLI DAG's step_runs writes (SPEC-0021 §Step warnings, AC-25)", () => {
  it("AC-25: a warning an executor returns is stored typed on its step, and still reaches the caller", async () => {
    const unchanged: StepWarning = { kind: "pages-unchanged", pages: [{ pageId: "pg002", error: "boom" }] }
    const derived: StepWarning = { kind: "source-assessment", warning: 2, critical: 0, incompletePages: 0 }
    const executors = new Map<StepName, StepExecutor>([
      ["image-cropping", async () => ({ warnings: [unchanged, derived] })],
      ["image-filtering", async () => ({ message: "12 pages" })],
    ])
    const events: ProgressEvent[] = []
    const storage = createBookStorage("book", root)
    try {
      await runPipelineDAG(executors, persistingProgress(storage, { emit: (event) => events.push(event) }))

      const stored = (step: StepName) => storage.getStepRuns().find((row) => row.step === step)
      // The derived kind travels on the event but is never stored, and the stored message renders only what is stored.
      expect(stored("image-cropping")).toMatchObject({
        status: "done",
        message: "Completed with 1 page(s) kept their extracted images unchanged after a failure: pg002 (boom).",
        warnings: [unchanged],
        warningSource: "recorded",
      })
      expect(stored("image-filtering")).toMatchObject({ status: "done", message: "12 pages", warnings: null, warningSource: "recorded" })
      expect(events).toContainEqual(expect.objectContaining({ type: "step-complete", step: "image-cropping", warnings: [unchanged, derived] }))
    } finally {
      storage.close()
    }
  })
})
