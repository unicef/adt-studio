import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

const catalogsDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../assets/adt/interface_translations",
)
const locales = fs.readdirSync(catalogsDir).filter((name) =>
  fs.existsSync(path.join(catalogsDir, name, "interface_translations.json")),
)

describe("reader interface catalogs", () => {
  it("covers the reader's locales", () => {
    expect(locales.length).toBeGreaterThanOrEqual(69)
  })

  it.each(["settings-section-text", "uppercase-label", "uppercase-description"])(
    "AC-12: every locale has the uppercase string %s",
    (key) => {
      const missing = locales.filter((locale) => {
        const catalog = JSON.parse(
          fs.readFileSync(path.join(catalogsDir, locale, "interface_translations.json"), "utf8"),
        ) as Record<string, unknown>
        const value = catalog[key]
        return typeof value !== "string" || value.trim() === ""
      })
      expect(missing).toEqual([])
    },
  )
})
