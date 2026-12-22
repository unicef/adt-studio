import { createStore } from "jotai"
import { describe, expect, it } from "vitest"
import { appConfigAtom, appFeaturesAtom, isSettingLocked, readerLockedSettingsAtom } from "./config.atoms"
import { readerUiAtom } from "./ui.atoms"

describe("reader UI feature visibility", () => {
  it("turns hidden features off and leaves the rest as packaged", () => {
    const store = createStore()
    store.set(appConfigAtom, {
      languages: { available: ["en"], default: "en" },
      features: { glossary: true, readAloud: true, easyRead: true },
    })
    store.set(readerUiAtom, { features: { hidden: ["glossary", "easyRead"], locked: ["theme"] } })
    expect(store.get(appFeaturesAtom)).toEqual({ glossary: false, readAloud: true, easyRead: false })
    expect(store.get(readerLockedSettingsAtom).has("theme")).toBe(true)
  })

  it("locks a setting the author locked in the Reader step", () => {
    const config = {
      languages: { available: ["en"], default: "en" },
      features: {},
      readerUi: { features: { locked: ["iconSize" as const] } },
    }
    expect(isSettingLocked(config, "iconSize")).toBe(true)
    expect(isSettingLocked(config, "theme")).toBe(false)
  })
})
