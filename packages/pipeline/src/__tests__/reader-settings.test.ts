import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import yaml from "js-yaml"
import { describe, expect, it } from "vitest"
import { AppConfig } from "@adt/types"
import { readerSettingsFromConfig } from "../reader-settings.js"

const repoConfig = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../config.yaml")

describe("readerSettingsFromConfig: uppercase", () => {
  it("AC-15: maps the uppercase default and lock into the reader config", () => {
    expect(readerSettingsFromConfig({ default_settings: { uppercase: false }, locked_settings: ["uppercase"] })).toEqual({
      defaultSettings: { uppercase: false },
      lockedSettings: ["uppercase"],
    })
  })

  it("AC-17: the default config does not lock uppercase", () => {
    const config = AppConfig.parse(yaml.load(fs.readFileSync(repoConfig, "utf8")))
    expect(config.locked_settings ?? []).not.toContain("uppercase")
    expect(readerSettingsFromConfig(config).lockedSettings ?? []).not.toContain("uppercase")
  })
})
