import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it } from "vitest"
import { PROJECT_BACKUP_EXCLUDED_DIRS } from "./export-service.js"
import { collectFilePaths } from "./zip-util.js"

let bookDir: string

beforeEach(() => {
  bookDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-zip-util-"))
  for (const file of [
    "book.db",
    ".cache/llm/call.json",
    ".cache/reader-runtime/abc/base.bundle.min.js",
    "adt/index.html",
    "images/adt/kept.png",
  ]) {
    fs.mkdirSync(path.dirname(path.join(bookDir, file)), { recursive: true })
    fs.writeFileSync(path.join(bookDir, file), "x")
  }
})

afterEach(() => {
  fs.rmSync(bookDir, { recursive: true, force: true })
})

it("AC-36: project backups keep the LLM cache and leave out compiled reader builds", () => {
  expect(collectFilePaths(bookDir, "", PROJECT_BACKUP_EXCLUDED_DIRS).sort()).toEqual([
    ".cache/llm/call.json",
    "book.db",
    "images/adt/kept.png",
  ])
})
