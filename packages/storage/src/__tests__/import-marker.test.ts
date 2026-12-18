import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it } from "vitest"
import { ADT_IMPORT_CURRENT_FILE, isImportedAdtProject } from "../index.js"

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

it("tells an imported ADT book by the importer's marker, the one definition the API and the CLI share", () => {
  const bookDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-import-marker-"))
  dirs.push(bookDir)
  expect(ADT_IMPORT_CURRENT_FILE).toBe(".adt-import-current.json")
  expect(isImportedAdtProject(bookDir)).toBe(false)
  fs.writeFileSync(path.join(bookDir, ADT_IMPORT_CURRENT_FILE), "{}")
  expect(isImportedAdtProject(bookDir)).toBe(true)
})
