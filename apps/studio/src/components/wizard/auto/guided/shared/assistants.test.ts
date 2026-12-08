import { existsSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))

import { ASSISTANT_OPTIONS, assistantScene, type AssistantScene } from "./assistants"
import { livePictures } from "./live/face"

const PUBLIC = join(__dirname, "../../../../../../public")

describe("assistant pictures", () => {
  it("every character has its live-face layers on disk", () => {
    const missing = ASSISTANT_OPTIONS.flatMap((option) => {
      if (option.id === "orb") return []
      const { face, front } = livePictures(option.id)
      return [face, front].filter((src): src is string => src !== null && !existsSync(join(PUBLIC, src)))
    })
    expect(missing).toEqual([])
  })

  it("every scene a character has is on disk", () => {
    const SCENES: AssistantScene[] = ["scan", "step-read", "step-check", "step-create"]
    const missing = ASSISTANT_OPTIONS.flatMap((option) =>
      SCENES.map((scene) => assistantScene(option.id, scene)).filter((src): src is string => src !== null && !existsSync(join(PUBLIC, src))),
    )
    expect(missing).toEqual([])
  })

  it("the characters with scan art have scenes, the others do not yet", () => {
    for (const id of ["wizard", "nerdy", "emo"] as const) expect(assistantScene(id, "scan")).not.toBeNull()
    for (const id of ["rocker", "singer", "skater", "painter", "pirate", "orb"] as const) expect(assistantScene(id, "step-read")).toBeNull()
  })
})
