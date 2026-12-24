import { expect, it } from "vitest"
import type { OutputIdentity, OutputStatus } from "@adt/types"
import { rerunPlan } from "./rerunPlan"

const output = (identity: OutputIdentity, more: Partial<OutputStatus> = {}): OutputStatus => ({
  identity, signature: "s", contentHash: "c", sourceText: "words", usable: true, current: true, protected: false, manual: false,
  excluded: false, missing: false, updateNeeded: false, warnings: [], pageIds: [], sectionIds: [], ...more,
})
const text = (id: string, language: string, more?: Partial<OutputStatus>) => output({ kind: "translation", id, language }, more)
const old = { updateNeeded: true, current: false }
const none = { missing: true, usable: false, current: false }
const mine = { protected: true, manual: true, current: false, warnings: [{ reason: "source-changed" as const }] }

it("counts every language: what is made again, what is up to date and what waits for the person", () => {
  const catalog = [text("a", "fr", old), text("b", "fr"), text("a", "es", none), text("b", "es", mine), text("c", "es", { excluded: true })]
  expect(rerunPlan("translate", catalog)).toEqual({ redo: 2, current: 1, waiting: 1, works: true })
})

it("has nothing to do when all is up to date, or when only the person's answers are left", () => {
  expect(rerunPlan("translate", [text("a", "fr"), text("b", "fr")])).toEqual({ redo: 0, current: 2, waiting: 0, works: false })
  expect(rerunPlan("translate", [text("a", "fr"), text("b", "fr", mine)])).toEqual({ redo: 0, current: 1, waiting: 1, works: false })
  // An edit whose original didn't change is not waiting for anything.
  expect(rerunPlan("translate", [text("a", "fr", { protected: true, manual: true })])).toMatchObject({ current: 1, waiting: 0 })
})

it("counts a clip once per language and voice, with its word timing", () => {
  const clip = (kind: "audio" | "timestamps", id: string, voiceSlot: "primary" | "secondary", more?: Partial<OutputStatus>) => output({ kind, id, language: "en", voiceSlot }, more)
  const catalog = [clip("audio", "a", "primary"), clip("timestamps", "a", "primary", none), clip("audio", "a", "secondary"), clip("timestamps", "a", "secondary")]
  expect(rerunPlan("speech", catalog)).toEqual({ redo: 1, current: 1, waiting: 0, works: true })
})

it("leaves out what another step still has to write", () => {
  expect(rerunPlan("translate", [text("a", "fr"), text("pg001_im001", "fr", { ...none, sourceText: "" })])).toEqual({ redo: 0, current: 1, waiting: 0, works: false })
})

it("knows that Languages, and not Read aloud, prepares the text that is read", () => {
  const speech = (reason: "preparation-missing" | "preparation-outdated" | "preparation-failed", more?: Partial<OutputStatus>) => output({ kind: "preparation", id: "a", language: "en" }, { warnings: [{ reason }], ...more })
  const all = [text("a", "fr"), output({ kind: "audio", id: "a", language: "en", voiceSlot: "primary" })]
  for (const reason of ["preparation-missing", "preparation-outdated"] as const) {
    expect(rerunPlan("translate", [...all, speech(reason)])).toMatchObject({ redo: 0, works: true })
    expect(rerunPlan("speech", [...all, speech(reason)])).toMatchObject({ redo: 0, works: false })
  }
  // A failed one is not tried again by a run, nor is the person's own wording.
  expect(rerunPlan("translate", [...all, speech("preparation-failed")]).works).toBe(false)
  expect(rerunPlan("translate", [...all, speech("preparation-outdated", { protected: true })]).works).toBe(false)
})
