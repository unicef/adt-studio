import type { OutputKind, OutputStatus } from "@adt/types"
import { expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({ Trans: () => null, useLingui: () => ({}) }))
vi.mock("@lingui/core/macro", () => ({ msg: () => ({}), plural: () => "" }))
vi.mock("@/components/pipeline/components/OutputReview", () => ({ OutputReviewDetails: () => null }))
const { clipNeedOf, clipTargets } = await import("./clipNeed")

const output = (kind: OutputKind, more: Partial<OutputStatus> = {}) =>
  ({ identity: { kind, id: "a", language: "en" }, signature: "s", contentHash: "c", usable: true, current: true, protected: false, manual: false, excluded: false, missing: false, updateNeeded: false, warnings: [], pageIds: [], sectionIds: [], ...more }) as OutputStatus
const upstream = (kind: OutputKind) => ({ current: false, warnings: [{ reason: "upstream", source: output(kind).identity }] }) as Partial<OutputStatus>
const said = (need: ReturnType<typeof clipNeedOf>) => need && `${need.part}: ${need.reason}`

it("needs nothing when its outputs are current, or when only the wording is and no recording depends on it", () => {
  expect(clipNeedOf({ speech: output("preparation"), audio: output("audio"), timing: output("timestamps") }, true)).toBeNull()
  expect(clipNeedOf({ speech: output("preparation", { updateNeeded: true }), audio: output("audio") }, true)).toBeNull()
})

it("says the first cause once: the wording, then the recording, then its word timing", () => {
  const mine = output("preparation", { manual: true, protected: true, warnings: [{ reason: "source-changed" }] })
  expect(said(clipNeedOf({ speech: mine, audio: output("audio", upstream("preparation")), timing: output("timestamps", upstream("audio")) }, true))).toBe("speech: edit")
  expect(said(clipNeedOf({ speech: output("preparation"), audio: output("audio", { updateNeeded: true }), timing: output("timestamps", upstream("audio")) }, true))).toBe("audio: changed")
  expect(said(clipNeedOf({ audio: output("audio"), timing: output("timestamps", { updateNeeded: true }) }, true))).toBe("timing: changed")
  expect(said(clipNeedOf({ audio: output("audio"), timing: output("timestamps", { missing: true, usable: false }) }, true))).toBe("timing: missing")
})

it("says there is no audio before anything else, also for a clip review doesn't know", () => {
  expect(said(clipNeedOf({ speech: output("preparation", { updateNeeded: true }), audio: output("audio", { missing: true }) }, false))).toBe("audio: missing")
  expect(clipNeedOf({}, false)).toEqual({ reason: "missing", part: "audio", output: undefined })
})

it("acts on the wording only when that is what needs the person", () => {
  const clip = { speech: output("preparation", { updateNeeded: true }), audio: output("audio", { updateNeeded: true }), timing: output("timestamps") }
  expect(clipTargets(clip, clipNeedOf(clip, true)).map((item) => item.identity.kind)).toEqual(["preparation", "audio", "timestamps"])
  const recording = { ...clip, speech: output("preparation") }
  expect(clipTargets(recording, clipNeedOf(recording, true)).map((item) => item.identity.kind)).toEqual(["audio", "timestamps"])
})
