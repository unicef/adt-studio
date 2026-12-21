import { existsSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"

vi.mock("@lingui/core/macro", () => ({ msg: (strings: TemplateStringsArray) => ({ id: strings.join("") }) }))

import { ASSISTANT_IDS } from "@/hooks/use-assistant-prefs"
import { CHARACTERS, assistantScene, type AssistantScene } from "./assistants"
import { LIVE, livePictures } from "./live/face"

const PUBLIC = join(__dirname, "../../../../../../public")

describe("assistant pictures", () => {
  it("AC-12: every character has its live-face layers on disk", () => {
    const missing = ASSISTANT_IDS.flatMap((id) => {
      const { face, front } = livePictures(id)
      return [face, front].filter((src): src is string => src !== null && !existsSync(join(PUBLIC, src)))
    })
    expect(missing).toEqual([])
  })

  it("AC-4: every scene a character has is on disk", () => {
    const SCENES: AssistantScene[] = ["scan", "step-read", "step-check", "step-create"]
    const missing = ASSISTANT_IDS.flatMap((id) =>
      SCENES.map((scene) => assistantScene(id, scene)).filter((src) => !existsSync(join(PUBLIC, src))),
    )
    expect(missing).toEqual([])
  })

  it("AC-12: every personality is a character with its live face and a ray", () => {
    for (const id of ASSISTANT_IDS) {
      expect(LIVE[id], id).toBeDefined()
      // The cone starts at the prop's tip, inside the ray.
      expect(CHARACTERS[id].scan.tipY, id).toBeGreaterThanOrEqual(0)
      expect(CHARACTERS[id].scan.tipY, id).toBeLessThanOrEqual(1)
    }
  })

  it("AC-4: every live face's hat tip sits above its face, so the head crop can keep it in view", () => {
    for (const [id, live] of Object.entries(LIVE)) {
      expect(live.hello.top, id).toBeGreaterThanOrEqual(0)
      expect(live.hello.top, id).toBeLessThan(live.hello.y)
    }
  })
})
