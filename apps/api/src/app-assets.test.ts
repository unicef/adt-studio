import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { zipSync, strToU8 } from "fflate"
import { afterEach, expect, it, vi } from "vitest"
import { createBookStorage } from "@adt/storage"
let root: string
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); if (root) fs.rmSync(root, { recursive: true, force: true }) })
it.each(["", "electron"])("the actual API serves configured assets despite a stale resource ZIP (host=%s)", async host => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-assets-host-"))
  const assets = path.join(root, "assets", "adt")
  const books = path.join(root, "books")
  fs.mkdirSync(assets, { recursive: true })
  fs.writeFileSync(path.join(assets, "base.bundle.min.js"), "/* intended assets */")
  const archive = path.join(root, "stale.zip")
  fs.writeFileSync(archive, zipSync({ "base.bundle.min.js": strToU8("/* obsolete override */") }))
  createBookStorage("book", books).close()
  vi.stubEnv("PROJECT_ROOT", root)
  vi.stubEnv("BOOKS_DIR", books)
  vi.stubEnv("WEB_ASSETS_DIR", assets)
  vi.stubEnv("ADT_RESOURCES_ZIP", archive)
  vi.stubEnv("ADT_ENVIRONMENT", host)
  const { default: app } = await import("./app.js")
  const response = await app.request("/api/books/book/adt-preview/assets/base.bundle.min.js")
  expect(response.status).toBe(200)
  expect(await response.text()).toBe("/* intended assets */")
  expect(fs.readFileSync(path.join(assets, "base.bundle.min.js"), "utf8")).toBe("/* intended assets */")
})
