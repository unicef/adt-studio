import fs from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"
import { createBookStorage } from "@adt/storage"

import { readAdtBundle } from "../bundle-reader.js"
import { planImportedCatalogStrings } from "../catalog-strings.js"
import { previewAdtRecoveryImport } from "../preview.js"
import { importAdtProject } from "../project-import.js"
import { adtTextFingerprint } from "@adt/pipeline"
import { strToU8, unzipSync, zipSync } from "fflate"
import {
  makeBooksDir,
  makeBundleWithAddedCatalogStrings,
  makeBundleWithFillInTheBlankAnswers,
  makeCurrentBundleWithExternallyAddedPage,
  makeFixedLayoutBundle,
} from "./fixtures.js"

/** The fixture with `edit` applied to its files after the export baseline. */
function variant(edit: (files: Record<string, Uint8Array>, read: (path: string) => any) => void): Buffer {
  const files = unzipSync(makeBundleWithAddedCatalogStrings())
  const read = (filePath: string) => JSON.parse(new TextDecoder().decode(files[filePath]))
  edit(files, read)
  return Buffer.from(zipSync(files))
}
const write = (value: unknown) => strToU8(JSON.stringify(value))

// SPEC-0031 D3: what the import can't keep is listed, never dropped silently.
describe("SPEC-0031: strings the import does not keep", () => {
  it("AC-13: lists strings the import does not keep", () => {
    const { notKept } = previewAdtRecoveryImport(makeBundleWithAddedCatalogStrings())
    expect(notKept).toEqual([
      { id: "qz001_que_easy_read", languages: ["en", "es"], reason: "easy-read-not-supported" },
      { id: "multiple-choice-correct-answer", languages: ["en", "es"], reason: "not-in-book" },
      // The context label is kept (D2); the status line is not.
      { id: "qz001_fb", languages: ["en", "es"], reason: "quiz-extra-text" },
    ])
  })

  it("AC-13: does not list stale or deleted companions, or an untouched export", () => {
    const ids = previewAdtRecoveryImport(makeBundleWithAddedCatalogStrings()).notKept.map((entry) => entry.id)
    expect(ids).not.toContain("pg001_n002_easy_read")
    expect(ids).not.toContain("pg001_n003_easy_read")
    expect(previewAdtRecoveryImport(makeBundleWithAddedCatalogStrings({ edited: false })).notKept).toEqual([])
  })

  it("AC-19: lists reader wording keys as not kept", () => {
    const plan = planImportedCatalogStrings(readAdtBundle(makeBundleWithAddedCatalogStrings()))
    expect(plan.notKept).toContainEqual({ id: "multiple-choice-correct-answer", languages: ["en", "es"], reason: "not-in-book" })
    expect(plan.catalog.entries.map((entry) => entry.id)).not.toContain("multiple-choice-correct-answer")
  })

  it("AC-20: the preview's not-kept list equals the import's record", () => {
    const archive = makeBundleWithAddedCatalogStrings()
    const booksDir = makeBooksDir("adt-0031-record-")
    const book = importAdtProject(archive, booksDir)
    const revisions = path.join(booksDir, book.label, ".adt-imports")
    const [revision] = fs.readdirSync(revisions)
    const record = JSON.parse(fs.readFileSync(path.join(revisions, revision, "import.json"), "utf8"))
    expect(record.notKept).toEqual(previewAdtRecoveryImport(archive).notKept)
  })

  it("AC-8: preview Easy Read counts match the import", () => {
    const archive = makeBundleWithAddedCatalogStrings()
    const bundle = readAdtBundle(archive)
    const plan = planImportedCatalogStrings(bundle)
    const kept = plan.easyReadIds.filter((id) => plan.isCurrent("en", id, bundle.texts.en[id]))
    const booksDir = makeBooksDir("adt-0031-counts-")
    const book = importAdtProject(archive, booksDir)
    const storage = createBookStorage(book.label, booksDir)
    try {
      const stored = (storage.getLatestNodeData("easy-read", "book")!.data as { blocks: Array<{ entries: Array<{ easyReadId: string }> }> })
        .blocks.flatMap((block) => block.entries.map((entry) => entry.easyReadId))
      expect(stored.sort()).toEqual(kept.sort())
      expect(previewAdtRecoveryImport(archive).featureRecovery["easy-read"]).toBe("partial")
    } finally {
      storage.close()
    }
  })
})

describe("SPEC-0031: quiz context label currency", () => {
  it("AC-10: does not recover a stale label translation", () => {
    // The label existed at export ("Old label" / its Spanish), then only the
    // English label was edited.
    const files = unzipSync(makeBundleWithAddedCatalogStrings())
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]))
    manifest.frozen.textFingerprints.en.qz001_ctx = adtTextFingerprint("Old label")
    manifest.frozen.textFingerprints.es.qz001_ctx = adtTextFingerprint("Preguntas sobre la página 1")
    files["manifest.json"] = strToU8(JSON.stringify(manifest))
    const bundle = readAdtBundle(Buffer.from(zipSync(files)))
    const plan = planImportedCatalogStrings(bundle)
    expect(plan.catalog.entries.find((entry) => entry.id === "qz001_ctx")?.text).toBe("Questions about page 1")
    expect(plan.isCurrent("es", "qz001_ctx", bundle.texts.es.qz001_ctx)).toBe(false)
    expect(plan.isCurrent("es", "qz001_ctx", "Preguntas sobre la página 1, editada")).toBe(true)
  })
})

// Findings of the independent code review of the fix.
describe("SPEC-0031: not-kept edge cases", () => {
  it("AC-13: lists nothing for Studio's own exports of other book shapes", () => {
    for (const archive of [makeFixedLayoutBundle(), makeBundleWithFillInTheBlankAnswers(), makeCurrentBundleWithExternallyAddedPage()]) {
      expect(previewAdtRecoveryImport(archive).notKept).toEqual([])
    }
  })

  it("AC-13: does not list an element deleted from its page whose texts were left behind", () => {
    const ids = previewAdtRecoveryImport(variant((files, read) => {
      for (const language of ["en", "es"]) {
        const texts = read(`content/i18n/${language}/texts.json`)
        texts.pg001_n003 = language === "en" ? "The End." : "Fin."
        files[`content/i18n/${language}/texts.json`] = write(texts)
      }
    })).notKept.map((entry) => entry.id)
    expect(ids).not.toContain("pg001_n003")
    expect(ids).not.toContain("pg001_n003_easy_read")
  })

  it("AC-13: lists a key that only a translation carries", () => {
    const { notKept } = previewAdtRecoveryImport(variant((files, read) => {
      const es = read("content/i18n/es/texts.json")
      es["true-false-correct"] = "¡Verdadero!"
      files["content/i18n/es/texts.json"] = write(es)
    }))
    expect(notKept).toContainEqual({ id: "true-false-correct", languages: ["es"], reason: "not-in-book" })
  })

  it("AC-13: lists the texts of a quiz the import cannot rebuild", () => {
    const { notKept } = previewAdtRecoveryImport(variant((files) => {
      const html = new TextDecoder().decode(files["qz001.html"])
      files["qz001.html"] = strToU8(html.replace('"qz001_o1":false', '"qz001_o1":true'))
    }))
    expect(notKept).toContainEqual({ id: "qz001_que", languages: ["en", "es"], reason: "quiz-extra-text" })
  })

  it("AC-13: does not list a stale Easy Read Studio has no Easy Read for", () => {
    const ids = previewAdtRecoveryImport(variant((files, read) => {
      const manifest = read("manifest.json")
      manifest.frozen.textFingerprints.en.qz001_que_easy_read = adtTextFingerprint("Where did the sun go?")
      files["manifest.json"] = write(manifest)
      const en = read("content/i18n/en/texts.json")
      en.qz001_que = "Where had the sun gone?"
      files["content/i18n/en/texts.json"] = write(en)
    })).notKept.map((entry) => entry.id)
    expect(ids).not.toContain("qz001_que_easy_read")
  })
})
