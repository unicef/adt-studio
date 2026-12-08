import { describe, expect, it } from "vitest"
import { reactsTo, settlePick, type Pick } from "./useJustPicked"

describe("the pick a reaction plays for", () => {
  it("reacts only for the assistant just picked here", () => {
    const pick: Pick = { id: "pirate", n: 1 }
    expect(reactsTo(null, "wizard")).toBe(false)
    expect(reactsTo(pick, "pirate")).toBe(true)
    expect(reactsTo(pick, "wizard")).toBe(false)
  })

  it("drops the pick once the saved assistant changes elsewhere, so coming back never replays the cheer", () => {
    const pick: Pick = { id: "emo", n: 1 }
    expect(settlePick(pick, "emo")).toBe(pick)
    expect(settlePick(null, "emo")).toBeNull()
    // Another window switches to the wizard, then back to Emo: nothing reacts.
    const afterWizard = settlePick(pick, "wizard")
    expect(afterWizard).toBeNull()
    expect(reactsTo(settlePick(afterWizard, "emo"), "emo")).toBe(false)
  })
})
