import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

/**
 * The reader's interface catalogs must stay key-complete against `en` (#1129).
 *
 * `t()` has no fallback to the English catalog: a key missing from a locale
 * renders the caller's English fallback, or the raw key when there is none, so
 * an Urdu book showed `dock-width-label` in its Settings panel. When you add
 * or rename a key in `en`, add it to every catalog in the same change,
 * translated from where the string renders in the reader.
 *
 * It also fails when the runtime reads a literal key that `en` lacks: those
 * keys exist in no catalog, so every language shows the code's English
 * fallback. This checks mechanics only (keys, empties, `${…}` and `{{…}}`
 * placeholders). It never judges or produces translations.
 */
const CATALOG_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../assets/adt/interface_translations",
)

const SRC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(full)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : []
  })
}

function readCatalog(locale: string): Record<string, unknown> {
  const file = path.join(CATALOG_DIR, locale, "interface_translations.json")
  return JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, unknown>
}

/** Both placeholder styles the catalogs use: `${name}` (runtime `t()`) and
 *  `{{name}}` (the tutorial announcements). */
function placeholders(value: string): string[] {
  return [...value.matchAll(/\$\{(.*?)\}|\{\{(.*?)\}\}/g)]
    .map((match) => (match[1] !== undefined ? `\${${match[1]}}` : `{{${match[2]}}}`))
    .sort()
}

const en = readCatalog("en") as Record<string, string>
const locales = fs
  .readdirSync(CATALOG_DIR, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== "en")
  .map((entry) => entry.name)
  .sort()

describe("reader interface catalogs", () => {
  it("finds the catalogs", () => {
    expect(Object.keys(en).length).toBeGreaterThan(0)
    expect(locales.length).toBeGreaterThan(0)
  })

  it.each(locales)("%s has exactly the keys of en", (locale) => {
    const catalog = readCatalog(locale)
    const missing = Object.keys(en).filter((key) => !(key in catalog))
    const extra = Object.keys(catalog).filter((key) => !(key in en))
    expect({ missing, extra }, `${locale}: add missing keys, remove keys en no longer has`).toEqual({
      missing: [],
      extra: [],
    })
  })

  it.each(locales)("%s has a non-empty string wherever en does", (locale) => {
    const catalog = readCatalog(locale)
    const empty = Object.keys(en).filter((key) => {
      const value = catalog[key]
      if (typeof value !== "string") return key in catalog
      return en[key].trim() !== "" && value.trim() === ""
    })
    expect(empty, `${locale}: empty or non-string values`).toEqual([])
  })

  it("has an en entry for every key the runtime reads", () => {
    // Literal keys passed to the translation helpers: t("k"), tr("k", "…"),
    // translate("k"), trChain(["k1", "k2"], "…"). Keys built at runtime are not
    // seen here; keep those in en by hand.
    const call = /\b(?:t|tr|translate|trChain)\(\s*(\[[^\]]*\]|(["'`])([a-z0-9]+(?:-[a-z0-9]+)+)\2)/g
    const missing = new Set<string>()
    for (const file of sourceFiles(SRC_DIR)) {
      for (const match of fs.readFileSync(file, "utf-8").matchAll(call)) {
        const keys = match[1].startsWith("[")
          ? [...match[1].matchAll(/["'`]([a-z0-9]+(?:-[a-z0-9]+)+)["'`]/g)].map((m) => m[1])
          : [match[3]]
        for (const key of keys) if (!(key in en)) missing.add(`${key} (${path.relative(SRC_DIR, file)})`)
      }
    }
    expect([...missing].sort(), "add these keys to en and every catalog").toEqual([])
  })

  it.each(locales)("%s keeps every ${…} and {{…}} placeholder of en", (locale) => {
    const catalog = readCatalog(locale)
    const mismatched = Object.keys(en).filter((key) => {
      const value = catalog[key]
      return typeof value === "string" && placeholders(value).join() !== placeholders(en[key]).join()
    })
    expect(mismatched, `${locale}: placeholders must match en exactly`).toEqual([])
  })
})
