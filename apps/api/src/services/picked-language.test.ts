import { describe, expect, it } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { strToU8, zipSync } from "fflate"
import { openBookDb } from "@adt/storage"
import { pickedLanguage } from "./picked-language.js"
import { previewImport } from "./import-service.js"

function globalConfig(dir: string, editing: string): string {
  const file = path.join(dir, "global.yaml")
  fs.writeFileSync(file, fs.readFileSync(new URL("../../../../config.yaml", import.meta.url), "utf-8") + `\nediting_language: ${editing}\n`)
  return file
}

describe("pickedLanguage", () => {
  it("reads and normalises editing_language, or gives null", () => {
    expect(pickedLanguage("editing_language: es-UY\n")).toBe("es-UY")
    expect(pickedLanguage("editing_language: pt_pt\n")).toBe("pt-PT")
    expect(pickedLanguage("concurrency: 4\n")).toBeNull()
    expect(pickedLanguage("editing_language: '  '\n")).toBeNull()
    expect(pickedLanguage("editing_language: [")).toBeNull()
    expect(pickedLanguage(null)).toBeNull()
  })

  it("falls back to the global config's, unless the book's config removes it with null", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-picked-language-"))
    try {
      const global = globalConfig(dir, "fr_ca")
      expect(pickedLanguage(null, global)).toBe("fr-CA")
      expect(pickedLanguage("concurrency: 4\n", global)).toBe("fr-CA")
      expect(pickedLanguage("editing_language: es-UY\n", global)).toBe("es-UY")
      expect(pickedLanguage("editing_language: null\n", global)).toBeNull()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("the import review's language", () => {
  function archive(config: string | null): Buffer {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-picked-language-"))
    try {
      const dbPath = path.join(dir, "book.db")
      const db = openBookDb(dbPath)
      db.run("INSERT INTO pages (page_id, page_number, text) VALUES (?, ?, ?)", ["pg001", 1, "Hola"])
      db.run("INSERT INTO node_data (node, item_id, version, data) VALUES (?, ?, ?, ?)", ["metadata", "book", 1, JSON.stringify({ title: "Libro", authors: [], publisher: null, language_code: "es", cover_page_number: 1, reasoning: "test" })])
      db.close()
      const files: Record<string, Uint8Array> = { "book.db": fs.readFileSync(dbPath) }
      if (config !== null) files["config.yaml"] = strToU8(config)
      return Buffer.from(zipSync(files))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }

  it("names the picked variety, as the library does", () => {
    expect(previewImport(archive("editing_language: es-UY\n")).languageCode).toBe("es-UY")
  })

  it("keeps the language read from the pages when none was picked", () => {
    expect(previewImport(archive(null)).languageCode).toBe("es")
    expect(previewImport(archive("concurrency: 4\n")).languageCode).toBe("es")
  })

  it("falls back to the global config's language, as the library does", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-picked-language-"))
    try {
      const global = globalConfig(dir, "es-UY")
      expect(previewImport(archive(null), global).languageCode).toBe("es-UY")
      expect(previewImport(archive("editing_language: null\n"), global).languageCode).toBe("es")
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
