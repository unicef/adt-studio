import { describe, expect, it } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { strToU8, zipSync } from "fflate"
import { openBookDb } from "@adt/storage"
import { pickedLanguageFromYaml } from "./picked-language.js"
import { previewImport } from "./import-service.js"

describe("pickedLanguageFromYaml", () => {
  it("reads and normalises editing_language, or gives null", () => {
    expect(pickedLanguageFromYaml("editing_language: es-UY\n")).toBe("es-UY")
    expect(pickedLanguageFromYaml("editing_language: pt_pt\n")).toBe("pt-PT")
    expect(pickedLanguageFromYaml("concurrency: 4\n")).toBeNull()
    expect(pickedLanguageFromYaml("editing_language: '  '\n")).toBeNull()
    expect(pickedLanguageFromYaml("editing_language: [")).toBeNull()
    expect(pickedLanguageFromYaml(null)).toBeNull()
  })
})

describe("the import review's language", () => {
  // A project archive: the book's database (its pages read as Spanish), and its config when it has one.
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
})
