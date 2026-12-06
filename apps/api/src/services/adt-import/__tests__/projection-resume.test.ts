import fs from "node:fs"
import path from "node:path"
import os from "node:os"

import { describe, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"

// Simulate a crash part-way through a projection replay.
vi.mock("../seed/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../seed/index.js")>()
  return {
    ...actual,
    seedImportedImages: (...args: Parameters<typeof actual.seedImportedImages>) => {
      if ((globalThis as { __failImages?: boolean }).__failImages) throw new Error("simulated crash in seedImportedImages")
      return actual.seedImportedImages(...args)
    },
  }
})

import { ADT_IMPORT_PROJECTION_VERSION, ensureImportedAdtProjectProjection } from "../projection.js"
import { strToU8, unzipSync, zipSync } from "fflate"
import { makeBundleWithAddedCatalogStrings, makeBundleWithEasyReadAndSignLanguage, seedFromArchive, temporaryRoots } from "./fixtures.js"

function imported(extra: Record<string, unknown> = {}) {
  const archive = makeBundleWithEasyReadAndSignLanguage()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-resume-"))
  temporaryRoots.push(dir)
  const session = seedFromArchive(archive, dir)
  const bookDir = path.join(dir, session.label)
  fs.mkdirSync(path.join(bookDir, ".adt-imports", "rev"), { recursive: true })
  fs.writeFileSync(path.join(bookDir, ".adt-imports", "rev", "source.zip"), archive)
  const currentPath = path.join(bookDir, ".adt-import-current.json")
  fs.writeFileSync(currentPath, JSON.stringify({
    version: 1,
    revisionId: "rev",
    projectionVersion: ADT_IMPORT_PROJECTION_VERSION - 1,
    ...extra,
  }))
  return { dir, label: session.label, readCurrent: () => JSON.parse(fs.readFileSync(currentPath, "utf8")) }
}

// F19: an interrupted upgrade is finished on the next start.
describe("projection replay", () => {
  it("resumes a replay a crash interrupted instead of skipping it", () => {
    const { dir, label, readCurrent } = imported()
    ;(globalThis as { __failImages?: boolean }).__failImages = true
    try {
      expect(() => ensureImportedAdtProjectProjection(label, dir)).toThrow(/simulated crash/)
    } finally {
      ;(globalThis as { __failImages?: boolean }).__failImages = false
    }
    expect(readCurrent()).toMatchObject({ projectionInProgress: true, projectionVersion: ADT_IMPORT_PROJECTION_VERSION - 1 })

    expect(ensureImportedAdtProjectProjection(label, dir)).toBe(true)
    const current = readCurrent()
    expect(current.projectionVersion).toBe(ADT_IMPORT_PROJECTION_VERSION)
    expect(current.projectionInProgress).toBeUndefined()
    expect(current.projectionReplaySkippedFrom).toBeUndefined()
    expect(current.projectedVersions).toEqual(expect.objectContaining({ "web-rendering/pg001": expect.any(Number) }))
  })

  it("never resumes over edits made after a failed replay", () => {
    const { dir, label, readCurrent } = imported()
    ;(globalThis as { __failImages?: boolean }).__failImages = true
    try {
      expect(() => ensureImportedAdtProjectProjection(label, dir)).toThrow(/simulated crash/)
    } finally {
      ;(globalThis as { __failImages?: boolean }).__failImages = false
    }
    // The user edits the book before the next attempt.
    const storage = createBookStorage(label, dir)
    try {
      const rendering = storage.getLatestNodeData("web-rendering", "pg001")!.data as { sections: Array<{ html: string }> }
      storage.putNodeData("web-rendering", "pg001", rendering)
    } finally {
      storage.close()
    }
    expect(ensureImportedAdtProjectProjection(label, dir)).toBe(false)
    expect(readCurrent()).toMatchObject({ projectionReplaySkippedFrom: ADT_IMPORT_PROJECTION_VERSION - 1 })
    expect(readCurrent().projectionInProgress).toBeUndefined()
  })

  it("does not bring back a sign-language video the user deleted", () => {
    const probe = imported()
    const ids = (() => {
      const storage = createBookStorage(probe.label, probe.dir)
      try {
        return storage.getSignLanguageVideos().map((video) => video.videoId)
      } finally {
        storage.close()
      }
    })()
    expect(ids.length).toBeGreaterThan(1)

    const { dir, label } = imported({ signLanguageVideoIds: ids })
    const storage = createBookStorage(label, dir)
    try {
      storage.deleteSignLanguageVideo(ids[0])
    } finally {
      storage.close()
    }
    expect(ensureImportedAdtProjectProjection(label, dir)).toBe(true)
    const after = createBookStorage(label, dir)
    try {
      expect(after.getSignLanguageVideos().map((video) => video.videoId)).not.toContain(ids[0])
    } finally {
      after.close()
    }
  })
})

// SPEC-0031 D7: an upgrade brings catalogs, translations and Easy Read the
// import wrote, and nobody changed since, in line with the current rules.
describe("SPEC-0031: projection upgrade", () => {
  /** As an import under the older rules left it: the same archive, without the
   * companions those rules dropped (text added after export) and without the
   * quiz label. The stored source archive is the full one. */
  function importedWithNewerCompanions() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-0031-upgrade-"))
    temporaryRoots.push(dir)
    const full = makeBundleWithAddedCatalogStrings()
    const files = unzipSync(full)
    const older = { ...files }
    const texts = (language: string) => JSON.parse(new TextDecoder().decode(files[`content/i18n/${language}/texts.json`]))
    const en = texts("en"); const es = texts("es")
    delete en.pg001_n004_easy_read; delete es.pg001_n004_easy_read; delete es.pg001_n004
    delete en.qz001_ctx; delete es.qz001_ctx
    older["content/i18n/en/texts.json"] = strToU8(JSON.stringify(en))
    older["content/i18n/es/texts.json"] = strToU8(JSON.stringify(es))
    const session = seedFromArchive(Buffer.from(zipSync(older)), dir)
    const bookDir = path.join(dir, session.label)
    fs.mkdirSync(path.join(bookDir, ".adt-imports", "rev"), { recursive: true })
    fs.writeFileSync(path.join(bookDir, ".adt-imports", "rev", "source.zip"), full)
    fs.writeFileSync(path.join(bookDir, ".adt-import-current.json"), JSON.stringify({
      version: 1, revisionId: "rev", projectionVersion: ADT_IMPORT_PROJECTION_VERSION - 1,
    }))
    return { dir, label: session.label }
  }
  const read = (dir: string, label: string) => {
    const storage = createBookStorage(label, dir)
    try {
      const es = storage.getLatestNodeData("text-catalog-translation", "es")!
      const easyRead = storage.getLatestNodeData("easy-read", "book")!
      const entries = (es.data as { entries: Array<{ id: string; text: string }> }).entries
      const blocks = (easyRead.data as { blocks: Array<{ entries: Array<{ easyReadId: string; text: string }> }> }).blocks
      const quiz = (storage.getLatestNodeData("quiz-generation", "book")!.data as { quizzes: Array<{ context?: string }> }).quizzes[0]
      return {
        quizContext: quiz.context,
        esVersion: es.version,
        es: entries.find((entry) => entry.id === "pg001_n004")?.text,
        easyReadVersion: easyRead.version,
        easyRead: blocks.flatMap((block) => block.entries).find((entry) => entry.easyReadId === "pg001_n004_easy_read")?.text,
      }
    } finally {
      storage.close()
    }
  }

  it("AC-16: replays an unchanged imported book after the projection bump", () => {
    const { dir, label } = importedWithNewerCompanions()
    expect(read(dir, label)).toEqual({ quizContext: undefined, esVersion: 1, es: undefined, easyReadVersion: 1, easyRead: undefined })
    expect(ensureImportedAdtProjectProjection(label, dir)).toBe(true)
    expect(read(dir, label)).toEqual({ quizContext: "Questions about page 1", esVersion: 2, es: "Los pájaros cantaron.", easyReadVersion: 2, easyRead: "Birds sang softly." })
  })

  it("AC-16: leaves Easy Read a pipeline run wrote alone, even as its first version", () => {
    // Imported without Easy Read, then the Easy Read stage wrote version 1.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-0031-generated-"))
    temporaryRoots.push(dir)
    const files = unzipSync(makeBundleWithAddedCatalogStrings())
    const withoutEasyRead = { ...files }
    for (const language of ["en", "es"]) {
      const texts = JSON.parse(new TextDecoder().decode(files[`content/i18n/${language}/texts.json`]))
      for (const id of Object.keys(texts)) if (id.endsWith("_easy_read")) delete texts[id]
      withoutEasyRead[`content/i18n/${language}/texts.json`] = strToU8(JSON.stringify(texts))
    }
    const session = seedFromArchive(Buffer.from(zipSync(withoutEasyRead)), dir)
    const storage = createBookStorage(session.label, dir)
    try {
      expect(storage.getLatestNodeData("easy-read", "book")).toBeNull()
      storage.putNodeData("easy-read", "book", { generatedAt: "ai", blocks: [{ pageId: "pg001", sectionId: "pg001_sec001", sectionIndex: 0, entries: [
        { sourceId: "pg001_n001", easyReadId: "pg001_n001_easy_read", originalText: "The sun rose.", text: "The sun is up.", pageId: "pg001", sectionId: "pg001_sec001", sectionIndex: 0 },
      ] }] })
    } finally {
      storage.close()
    }
    const bookDir = path.join(dir, session.label)
    fs.mkdirSync(path.join(bookDir, ".adt-imports", "rev"), { recursive: true })
    fs.writeFileSync(path.join(bookDir, ".adt-imports", "rev", "source.zip"), makeBundleWithAddedCatalogStrings())
    fs.writeFileSync(path.join(bookDir, ".adt-import-current.json"), JSON.stringify({
      version: 1, revisionId: "rev", projectionVersion: ADT_IMPORT_PROJECTION_VERSION - 1,
    }))
    ensureImportedAdtProjectProjection(session.label, dir)
    const after = createBookStorage(session.label, dir)
    try {
      const row = after.getLatestNodeData("easy-read", "book")!
      expect(row.version).toBe(1)
      expect(JSON.stringify(row.data)).toContain("The sun is up.")
    } finally {
      after.close()
    }
  })

  it("AC-16: leaves translations and Easy Read changed since the import alone", () => {
    const { dir, label } = importedWithNewerCompanions()
    const storage = createBookStorage(label, dir)
    try {
      for (const node of ["text-catalog-translation", "easy-read"] as const) {
        const itemId = node === "easy-read" ? "book" : "es"
        storage.putNodeData(node, itemId, storage.getLatestNodeData(node, itemId)!.data)
      }
    } finally {
      storage.close()
    }
    ensureImportedAdtProjectProjection(label, dir)
    expect(read(dir, label)).toMatchObject({ esVersion: 2, es: undefined, easyReadVersion: 2, easyRead: undefined })
  })
})
