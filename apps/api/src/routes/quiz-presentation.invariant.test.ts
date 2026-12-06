import { readdirSync, readFileSync, statSync } from "node:fs"
import os from "node:os"
import fs from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, join, resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { createBookStorage } from "@adt/storage"
import {
  CATALOG_OUTPUT_NODES,
  IMAGE_SET_CHANGE_CLEAR_NODE_TYPES,
  QUIZ_PRESENTATION_NODE,
  STAGE_ORDER,
  getStageClearNodes,
  getStageRerunClearNodes,
} from "@adt/types"

// docs/INVARIANTS.md row 12 (SPEC-0030): a kept imported quiz design
// (`quiz-presentation`) is authored content. Quiz runs, stage invalidation and
// import projection replays never clear it.

const API_SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const PACKAGES_ROOT = resolve(API_SRC, "../../../packages")

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full))
    else if (name.endsWith(".ts") && !name.endsWith(".test.ts")) out.push(full)
  }
  return out
}

function allSources(): string[] {
  const files = sourceFiles(API_SRC)
  for (const name of readdirSync(PACKAGES_ROOT)) {
    const src = join(PACKAGES_ROOT, name, "src")
    try {
      if (statSync(src).isDirectory()) files.push(...sourceFiles(src))
    } catch {
      // Package without a src directory.
    }
  }
  return files
}

function clearCallArguments(source: string): string[] {
  const marker = "clearNodesByType("
  const calls: string[] = []
  let index = source.indexOf(marker)
  while (index !== -1) {
    let depth = 0
    let end = index + marker.length - 1
    for (; end < source.length; end++) {
      if (source[end] === "(") depth++
      else if (source[end] === ")" && --depth === 0) break
    }
    calls.push(source.slice(index + marker.length, end))
    index = source.indexOf(marker, end)
  }
  return calls
}

describe("quiz-presentation invariant (SPEC-0030 AC-16)", () => {
  it("AC-16: never appears in a clearNodesByType call", () => {
    const offenders = allSources().filter((file) => clearCallArguments(readFileSync(file, "utf8"))
      .some((args) => args.includes(QUIZ_PRESENTATION_NODE) || args.includes("QUIZ_PRESENTATION_NODE")))
    expect(offenders).toEqual([])
  })

  it("AC-16: is in no clear list", () => {
    expect([...IMAGE_SET_CHANGE_CLEAR_NODE_TYPES]).not.toContain(QUIZ_PRESENTATION_NODE)
    expect([...CATALOG_OUTPUT_NODES]).not.toContain(QUIZ_PRESENTATION_NODE)
    for (const from of STAGE_ORDER) {
      expect(getStageClearNodes(from)).not.toContain(QUIZ_PRESENTATION_NODE)
      for (const to of STAGE_ORDER) expect(getStageRerunClearNodes(from, to)).not.toContain(QUIZ_PRESENTATION_NODE)
    }
  })

  it("AC-16: storage refuses to clear it", () => {
    const root = fs.mkdtempSync(join(os.tmpdir(), "adt-quiz-design-invariant-"))
    try {
      const storage = createBookStorage("book", root)
      try {
        storage.putNodeData(QUIZ_PRESENTATION_NODE, "qz001", { mode: "studio" })
        expect(() => storage.clearNodesByType([QUIZ_PRESENTATION_NODE])).toThrow(/authored content/)
        expect(storage.getLatestNodeData(QUIZ_PRESENTATION_NODE, "qz001")?.version).toBe(1)
      } finally {
        storage.close()
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
})
