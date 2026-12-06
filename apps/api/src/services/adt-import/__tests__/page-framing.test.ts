import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"
import { loadBookConfig, packageAdtWeb, readContentFrame, readerSettingsFromConfig } from "@adt/pipeline"
import { createBookStorage } from "@adt/storage"
import { strToU8, unzipSync, zipSync } from "fflate"
import yaml from "js-yaml"

import { exportAdt } from "../../export-service.js"
import { readAdtBundle } from "../bundle-reader.js"
import { analyzeImportedContentFrames, editedContentFramePages } from "../content-frames.js"
import { previewAdtRecoveryImport } from "../preview.js"
import { importAdtProject } from "../project-import.js"
import {
  ADT_IMPORT_PROJECTION_VERSION,
  ensureImportedAdtProjectProjection,
  readReplayedNodeVersions,
} from "../projection.js"
import { readImportedAdtCurrent, writeImportedAdtCurrent } from "../source.js"
import { createBookRoutes } from "../../../routes/books.js"
import {
  FRAMED_READING_CLASSES as READING_FRAME,
  FRAMED_SECOND_CLASSES as SECOND_FRAME,
  json,
  makeFramedBundle,
  seedFromArchive,
  temporaryRoots,
} from "./fixtures.js"

// SPEC-0032 D1: an imported page keeps its `#content` framing (width, padding,
// background). Studio's own framing is kept without asking; framing edited
// outside Studio only when the author opts in.

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

function createWebAssets(dir: string): void {
  fs.mkdirSync(path.join(dir, "libs", "fontawesome", "css"), { recursive: true })
  fs.writeFileSync(path.join(dir, "base.bundle.min.js"), "window.__ADT_TEST__ = true;\n")
  fs.writeFileSync(path.join(dir, "base.bundle.local.js"), "window.__ADT_TEST__ = true;\n")
  fs.writeFileSync(path.join(dir, "base.bundle.min.js.map"), '{"version":3,"sources":[],"mappings":""}')
  fs.writeFileSync(path.join(dir, "fonts.css"), "body { font-family: serif; }")
  fs.writeFileSync(path.join(dir, "libs", "fontawesome", "css", "all.min.css"), "/* test icons */")
  // Tailwind v4, as the app ships it, so kept classes really get CSS rules.
  fs.writeFileSync(path.join(dir, "tailwind_css.css"), '@import "tailwindcss";\n')
}

function newRoot(): { booksDir: string; webAssetsDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-framing-"))
  temporaryRoots.push(root)
  const booksDir = path.join(root, "books")
  const webAssetsDir = path.join(root, "web-assets")
  fs.mkdirSync(booksDir)
  createWebAssets(webAssetsDir)
  return { booksDir, webAssetsDir }
}

async function exportBook(label: string, booksDir: string, webAssetsDir: string, archive: Buffer): Promise<Buffer> {
  const source = readAdtBundle(archive)
  const storage = createBookStorage(label, booksDir)
  try {
    await packageAdtWeb(storage, {
      bookDir: path.join(booksDir, label),
      label,
      language: source.manifest.languages.source,
      outputLanguages: source.manifest.languages.output,
      title: source.title,
      webAssetsDir,
      ...readerSettingsFromConfig(loadBookConfig(label, booksDir)),
    })
  } finally {
    storage.close()
  }
  return Buffer.from(await new Response((await exportAdt(label, booksDir)).stream).arrayBuffer())
}

/** Import `archive` (optionally keeping edited layouts), export it again. */
async function importThenExport(archive: Buffer, keepEditedLayouts = false): Promise<Buffer> {
  const { booksDir, webAssetsDir } = newRoot()
  const session = seedFromArchive(archive, booksDir, undefined, undefined, { keepEditedLayouts })
  return exportBook(session.label, booksDir, webAssetsDir, archive)
}

/** Each page's `#content` framing, by href. */
function framesOf(archive: Buffer): Record<string, ReturnType<typeof readContentFrame>> {
  const bundle = readAdtBundle(archive)
  return Object.fromEntries(bundle.pages.map((page) => [page.href, readContentFrame(bundle.pageHtml[page.href] ?? "")]))
}

const classes = (value: string) => value.split(" ")

/** Replace a page's `#content` classes in an archive, as an outside editor would. */
function editFrame(archive: Buffer, href: string, from: string, to: string): Buffer {
  const files = unzipSync(archive)
  const root = readAdtBundle(archive).root
  const html = new TextDecoder().decode(files[`${root}${href}`])
  expect(html).toContain(from)
  files[`${root}${href}`] = strToU8(html.replace(from, to))
  return Buffer.from(zipSync(files))
}

/** A Studio export of the framed book: the starting point an author re-imports. */
async function studioExport(): Promise<Buffer> {
  return importThenExport(makeFramedBundle(), true)
}

describe("imported page framing (SPEC-0032 D1)", () => {
  it("AC-1: keeps each page's #content framing through an unedited round trip", async () => {
    const original = await studioExport()
    expect(framesOf(original)["pg001_sec001.html"]).toEqual({ classes: classes(READING_FRAME) })
    expect(framesOf(original)["pg002_sec001.html"]).toEqual({ classes: classes(SECOND_FRAME) })

    const again = await importThenExport(original)

    expect(framesOf(again)).toEqual(framesOf(original))
    // The exported page still fades in through Studio's own class.
    const page = readAdtBundle(again).pageHtml["pg001_sec001.html"]
    expect(page).toMatch(/<div id="content" class="container mx-auto max-w-5xl[^"]* opacity-0">/)
  })

  it("AC-4: records each page's framing in the export manifest", async () => {
    const original = await studioExport()
    const frames = readAdtBundle(original).manifest.frozen?.contentFrames
    expect(frames?.["pg001_sec001.html"]).toEqual({ classes: classes(READING_FRAME) })
    expect(frames?.["qz001.html"]?.classes).toContain("min-h-screen")
  })

  it("AC-4: tells Studio's framing from an edited one, with or without the recorded framing", async () => {
    const original = await studioExport()
    const edited = editFrame(original, "pg002_sec001.html", "max-w-4xl p-6 bg-white", "max-w-2xl px-10 py-16 bg-amber-50")

    expect(editedContentFramePages(readAdtBundle(original))).toEqual([])
    expect(editedContentFramePages(readAdtBundle(edited))).toEqual([{ sectionId: "pg002_sec001", href: "pg002_sec001.html" }])

    // An older export records whole-page fingerprints only.
    const files = unzipSync(edited)
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]))
    delete manifest.frozen.contentFrames
    files["manifest.json"] = json(manifest)
    const older = readAdtBundle(Buffer.from(zipSync(files)))
    const byHref = Object.fromEntries(analyzeImportedContentFrames(older).map((entry) => [entry.href, entry]))
    expect(byHref["pg001_sec001.html"].edited).toBe(false)
    expect(byHref["pg002_sec001.html"].edited).toBe(true)
    expect(byHref["pg002_sec001.html"].studioFrame).toBeNull()

    // With no fingerprints at all, every framed page counts as edited.
    expect(editedContentFramePages(readAdtBundle(makeFramedBundle())).map((page) => page.sectionId))
      .toEqual(["pg001_sec001", "pg002_sec001"])
  })

  it("AC-5: without the opt-in, an edited framing goes back to the one Studio exported", async () => {
    const original = await studioExport()
    const edited = editFrame(
      editFrame(original, "pg002_sec001.html", "max-w-4xl p-6 bg-white", "max-w-2xl px-10 py-16 bg-amber-50"),
      "qz001.html",
      "container content mx-auto w-full min-h-screen px-8 py-8 flex items-center justify-center",
      "mx-auto max-w-md pt-6",
    )

    const again = await importThenExport(edited)

    expect(framesOf(again)["pg002_sec001.html"]).toEqual({ classes: classes(SECOND_FRAME) })
    expect(framesOf(again)["pg001_sec001.html"]).toEqual({ classes: classes(READING_FRAME) })
    expect(framesOf(again)["qz001.html"]).toEqual(framesOf(original)["qz001.html"])
  })

  it("AC-6: with the opt-in, an edited framing is kept on reading and quiz pages", async () => {
    const original = await studioExport()
    const edited = editFrame(
      editFrame(original, "pg002_sec001.html", "max-w-4xl p-6 bg-white", "max-w-2xl px-10 py-16 bg-amber-50"),
      "qz001.html",
      "container content mx-auto w-full min-h-screen px-8 py-8 flex items-center justify-center",
      "mx-auto max-w-md pt-6",
    )

    const again = await importThenExport(edited, true)

    expect(framesOf(again)["pg002_sec001.html"]).toEqual({ classes: classes("container content mx-auto max-w-2xl px-10 py-16 bg-amber-50") })
    expect(framesOf(again)["qz001.html"]).toEqual({ classes: classes("mx-auto max-w-md pt-6") })
    // Kept classes get CSS: the reader's stylesheet is built from the written pages.
    const files = unzipSync(again)
    const root = readAdtBundle(again).root
    const css = new TextDecoder().decode(files[`${root}content/tailwind_output.css`])
    expect(css).toContain(".max-w-2xl")
    expect(css).toContain(".bg-amber-50")
  })

  it("AC-7: the preview lists the edited pages, and the import records the author's choice", async () => {
    const original = await studioExport()
    const edited = editFrame(original, "pg002_sec001.html", "max-w-4xl p-6 bg-white", "max-w-2xl px-10 py-16 bg-amber-50")

    expect(previewAdtRecoveryImport(edited).editedLayoutPages).toEqual([{ sectionId: "pg002_sec001", href: "pg002_sec001.html" }])
    expect(previewAdtRecoveryImport(original).editedLayoutPages).toEqual([])

    const { booksDir } = newRoot()
    const book = importAdtProject(edited, booksDir, { keepEditedLayouts: true })
    expect(readImportedAdtCurrent(path.join(booksDir, book.label)).keepEditedLayouts).toBe(true)
    const storage = createBookStorage(book.label, booksDir)
    try {
      const rendering = storage.getLatestNodeData("web-rendering", "pg002")?.data as { sections: Array<{ html: string }> }
      expect(rendering.sections[0].html).toMatch(/^<div id="content" class="container content mx-auto max-w-2xl px-10 py-16 bg-amber-50">/)
    } finally {
      storage.close()
    }
  })

  it("AC-8: re-projects an older import nobody changed, adding Studio's framing as new versions", async () => {
    const original = await studioExport()
    const { booksDir } = newRoot()
    const book = importAdtProject(original, booksDir)
    const bookDir = path.join(booksDir, book.label)

    // Make it look like an import made before SPEC-0032: its page stored
    // without a wrapper, at the previous projection version, unchanged since.
    const storage = createBookStorage(book.label, booksDir)
    let before: number
    try {
      const row = storage.getLatestNodeData("web-rendering", "pg001")!
      const data = row.data as { sections: Array<{ html: string }> }
      storage.putNodeData("web-rendering", "pg001", {
        ...data,
        sections: data.sections.map((section) => ({ ...section, html: section.html.replace(/^<div id="content"[^>]*>([\s\S]*)<\/div>$/, "$1") })),
      })
      before = storage.getLatestNodeData("web-rendering", "pg001")!.version
      expect((storage.getLatestNodeData("web-rendering", "pg001")!.data as { sections: Array<{ html: string }> }).sections[0].html).toMatch(/^<section/)
    } finally {
      storage.close()
    }
    const current = readImportedAdtCurrent(bookDir)
    writeImportedAdtCurrent(bookDir, {
      ...current,
      projectionVersion: ADT_IMPORT_PROJECTION_VERSION - 1,
      projectedVersions: readReplayedNodeVersions(book.label, booksDir),
    })

    expect(ensureImportedAdtProjectProjection(book.label, booksDir)).toBe(true)

    const after = createBookStorage(book.label, booksDir)
    try {
      const row = after.getLatestNodeData("web-rendering", "pg001")!
      expect(row.version).toBeGreaterThan(before)
      expect((row.data as { sections: Array<{ html: string }> }).sections[0].html)
        .toMatch(/^<div id="content" class="container mx-auto max-w-5xl/)
    } finally {
      after.close()
    }
  })

  it("AC-3: a manifest record changed outside Studio is sanitized before it is stored", async () => {
    const original = await studioExport()
    const edited = editFrame(original, "pg002_sec001.html", "max-w-4xl p-6 bg-white", "max-w-2xl px-10 py-16 bg-amber-50")
    const files = unzipSync(edited)
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]))
    manifest.frozen.contentFrames["pg002_sec001.html"] = {
      classes: ["bg-[url(https://t.example/a.png)]", "opacity-0", "max-w-3xl"],
      style: "background:url(https://t.example/b.png)",
      backgroundColor: "red;background-image:url(https://t.example/c.png)",
    }
    files["manifest.json"] = json(manifest)

    const again = await importThenExport(Buffer.from(zipSync(files)))

    const page = readAdtBundle(again).pageHtml["pg002_sec001.html"]
    expect(page).not.toContain("t.example")
    expect(framesOf(again)["pg002_sec001.html"]).toEqual({ classes: ["max-w-3xl"] })
  })

  it("AC-5: on an older export without the record, an edited page not kept gets Studio's bare wrapper", async () => {
    const original = await studioExport()
    const files = unzipSync(editFrame(original, "pg002_sec001.html", "max-w-4xl p-6 bg-white", "max-w-2xl bg-amber-50"))
    const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]))
    delete manifest.frozen.contentFrames
    files["manifest.json"] = json(manifest)

    const again = await importThenExport(Buffer.from(zipSync(files)))

    expect(framesOf(again)["pg002_sec001.html"]).toBeNull()
    expect(framesOf(again)["pg001_sec001.html"]).toEqual({ classes: READING_FRAME.split(" ") })
  })

  it("AC-7: the import route passes the author's choice on", async () => {
    const original = await studioExport()
    const edited = editFrame(original, "pg002_sec001.html", "max-w-4xl p-6 bg-white", "max-w-2xl px-10 py-16 bg-amber-50")
    const { booksDir } = newRoot()
    const app = createBookRoutes(booksDir)
    const form = new FormData()
    form.append("zip", new Blob([edited], { type: "application/zip" }), "edited.zip")
    form.append("activityDecisions", "[]")
    form.append("keepEditedLayouts", "true")
    const response = await app.request("/books/import-adt", { method: "POST", body: form })
    expect(response.status).toBe(201)
    const { label } = await response.json() as { label: string }
    expect(readImportedAdtCurrent(path.join(booksDir, label)).keepEditedLayouts).toBe(true)
  })

  it("AC-8: a replay of an import made without the opt-in adds no edited framing", async () => {
    const original = await studioExport()
    const edited = editFrame(original, "pg002_sec001.html", "max-w-4xl p-6 bg-white", "max-w-2xl px-10 py-16 bg-amber-50")
    const { booksDir } = newRoot()
    const book = importAdtProject(edited, booksDir)
    const bookDir = path.join(booksDir, book.label)
    writeImportedAdtCurrent(bookDir, {
      ...readImportedAdtCurrent(bookDir),
      projectionVersion: ADT_IMPORT_PROJECTION_VERSION - 1,
      projectedVersions: readReplayedNodeVersions(book.label, booksDir),
    })

    expect(ensureImportedAdtProjectProjection(book.label, booksDir)).toBe(true)

    const storage = createBookStorage(book.label, booksDir)
    try {
      const html = (storage.getLatestNodeData("web-rendering", "pg002")!.data as { sections: Array<{ html: string }> }).sections[0].html
      expect(html).toMatch(/^<div id="content" class="container content mx-auto max-w-4xl p-6 bg-white">/)
      expect(html).not.toContain("bg-amber-50")
    } finally {
      storage.close()
    }
  })

  it("AC-9: a quiz keeps its framing through a quiz edit's schema", async () => {
    const { Quiz } = await import("@adt/types")
    const parsed = Quiz.omit({ source: true }).parse({
      quizId: "qz001",
      quizIndex: 0,
      afterPageId: "pg001",
      pageIds: ["pg001"],
      question: "Q?",
      options: [{ text: "A", explanation: "" }, { text: "B", explanation: "" }, { text: "C", explanation: "" }],
      answerIndex: 1,
      reasoning: "",
      contentFrame: { classes: ["mx-auto", "max-w-md"] },
    })
    expect(parsed.contentFrame).toEqual({ classes: ["mx-auto", "max-w-md"] })
  })

  it("AC-10: keeps reader defaults, and a later change to the book's settings wins", async () => {
    const original = await studioExport()
    const files = unzipSync(original)
    const root = readAdtBundle(original).root
    const config = JSON.parse(new TextDecoder().decode(files[`${root}assets/config.json`]))
    files[`${root}assets/config.json`] = json({
      ...config,
      defaultSettings: { theme: "light", iconSize: "lg", dockLayout: { position: "bottom" } },
      lockedSettings: ["theme"],
    })
    const archive = Buffer.from(zipSync(files))

    const { booksDir, webAssetsDir } = newRoot()
    const session = seedFromArchive(archive, booksDir)
    const configPath = path.join(booksDir, session.label, "config.yaml")
    const bookConfig = yaml.load(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>
    expect(bookConfig.default_settings).toEqual({ theme: "light", icon_size: "lg", dock_layout: { position: "bottom" } })
    fs.writeFileSync(configPath, yaml.dump({ ...bookConfig, default_settings: { theme: "dark", icon_size: "lg", dock_layout: { position: "bottom" } } }))

    const exported = await exportBook(session.label, booksDir, webAssetsDir, archive)
    const out = JSON.parse(new TextDecoder().decode(unzipSync(exported)[`${readAdtBundle(exported).root}assets/config.json`]))
    expect(out.defaultSettings).toMatchObject({ theme: "dark", iconSize: "lg", dockLayout: { position: "bottom" } })
    expect(out.lockedSettings).toEqual(["theme"])
  })
})
