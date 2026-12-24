import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it } from "vitest"
import {
  BookBusyError,
  captureCurrentBookWriter,
  retainBookDatabase,
  ownsBookWriter,
  withBookWriter,
} from "../book-writer.js"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

function book() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-writer-witness-"))
  dirs.push(dir)
  return dir
}

it("retains a frozen canonical witness across awaited work in its writer scope", async () => {
  const dir = book()
  const alias = path.join(dir, "alias")
  fs.symlinkSync(dir, alias, "dir")
  const witness = await withBookWriter(alias, async () => {
    const held = captureCurrentBookWriter(alias)
    expect(held.canonicalBookDir).toBe(fs.realpathSync(dir))
    expect(Object.isFrozen(held)).toBe(true)
    expect(Object.keys(held).sort()).toEqual(["assertActive", "canonicalBookDir"])
    await Promise.resolve()
    expect(() => held.assertActive()).not.toThrow()
    return held
  })
  expect(() => witness.assertActive()).toThrow(BookBusyError)
})

it("expires a nested scope witness while its outer scope and physical lease stay active", async () => {
  const dir = book()
  await withBookWriter(dir, async () => {
    const outer = captureCurrentBookWriter(dir)
    const nested = await withBookWriter(dir, async () => {
      const held = captureCurrentBookWriter(dir)
      await Promise.resolve()
      expect(() => outer.assertActive()).not.toThrow()
      expect(() => held.assertActive()).not.toThrow()
      return held
    })
    expect(() => outer.assertActive()).not.toThrow()
    expect(() => nested.assertActive()).toThrow(BookBusyError)
    withBookWriter(dir, () => {
      expect(() => nested.assertActive()).toThrow(BookBusyError)
      expect(() => captureCurrentBookWriter(dir).assertActive()).not.toThrow()
    })
  })
})

it("does not revive after release and reacquisition, including while a database pin holds the old lease", () => {
  const dir = book()
  const releaseDatabase = retainBookDatabase(path.join(dir, "book.db"))
  try {
    const prior = withBookWriter(dir, () => captureCurrentBookWriter(dir))
    withBookWriter(dir, () => {
      expect(() => prior.assertActive()).toThrow(BookBusyError)
      expect(() => captureCurrentBookWriter(dir).assertActive()).not.toThrow()
    })
    releaseDatabase()
    withBookWriter(dir, () => {
      expect(() => prior.assertActive()).toThrow(BookBusyError)
      expect(() => captureCurrentBookWriter(dir).assertActive()).not.toThrow()
    })
  } finally { releaseDatabase() }
})

it("requires active writer authority for the exact book, never a database pin or unrelated caller", async () => {
  const dir = book()
  const foreign = book()
  expect(() => captureCurrentBookWriter(dir)).toThrow(BookBusyError)
  const releaseDatabase = retainBookDatabase(path.join(dir, "book.db"))
  try { expect(() => captureCurrentBookWriter(dir)).toThrow(BookBusyError) }
  finally { releaseDatabase() }

  let finish!: () => void
  let held!: ReturnType<typeof captureCurrentBookWriter>
  const pending = withBookWriter(dir, async () => {
    held = captureCurrentBookWriter(dir)
    expect(() => captureCurrentBookWriter(foreign)).toThrow(BookBusyError)
    await new Promise<void>((resolve) => { finish = resolve })
    expect(() => held.assertActive()).not.toThrow()
  })
  try {
    expect(() => held.assertActive()).toThrow(BookBusyError)
    expect(() => captureCurrentBookWriter(dir)).toThrow(BookBusyError)
    withBookWriter(foreign, () => {
      expect(() => held.assertActive()).toThrow(BookBusyError)
      expect(() => captureCurrentBookWriter(dir)).toThrow(BookBusyError)
    })
  } finally { finish(); await pending }
})

it("rechecks the physical owner token without consuming or replacing its evidence", () => {
  const dir = book()
  const untouched = path.join(dir, "manual.txt")
  fs.writeFileSync(untouched, "manual work")
  withBookWriter(dir, () => {
    const held = captureCurrentBookWriter(dir)
    const lock = path.join(dir, ".book-writer.json")
    const original = fs.readFileSync(lock)
    const changed = JSON.stringify({ ...JSON.parse(original.toString()), token: "00000000-0000-4000-8000-000000000000" })
    try {
      fs.writeFileSync(lock, changed)
      expect(() => held.assertActive()).toThrow(BookBusyError)
      expect(() => captureCurrentBookWriter(dir)).toThrow(BookBusyError)
      expect(fs.readFileSync(lock, "utf8")).toBe(changed)
      expect(fs.readFileSync(untouched, "utf8")).toBe("manual work")
    } finally { fs.writeFileSync(lock, original) }
    expect(() => held.assertActive()).not.toThrow()
  })
  expect(fs.readFileSync(untouched, "utf8")).toBe("manual work")
  expect(fs.existsSync(path.join(dir, ".book-writer.json"))).toBe(false)
})

it("refuses an outer witness in a leftover continuation of a settled nested scope", async () => {
  const dir = book()
  await withBookWriter(dir, async () => {
    const outer = captureCurrentBookWriter(dir)
    let resume!: () => void
    let continuation!: Promise<void>
    await withBookWriter(dir, async () => {
      continuation = new Promise<void>(resolve => { resume = resolve }).then(() => {
        expect(ownsBookWriter(dir)).toBe(false)
        expect(() => outer.assertActive()).toThrow(BookBusyError)
      })
    })
    expect(() => outer.assertActive()).not.toThrow()
    resume()
    await continuation
    expect(() => outer.assertActive()).not.toThrow()
  })
})

it("refuses a moved canonical book even when its old path still reaches the lease", () => {
  const dir = book()
  const moved = `${dir}-moved`
  withBookWriter(dir, () => {
    const held = captureCurrentBookWriter(dir)
    fs.renameSync(dir, moved)
    try {
      fs.symlinkSync(moved, dir, "dir")
      expect(fs.existsSync(path.join(dir, ".book-writer.json"))).toBe(true)
      expect(() => held.assertActive()).toThrow(BookBusyError)
    } finally {
      if (fs.lstatSync(dir, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(dir)
      fs.renameSync(moved, dir)
    }
    expect(() => held.assertActive()).not.toThrow()
  })
  expect(fs.existsSync(path.join(dir, ".book-writer.json"))).toBe(false)
})
