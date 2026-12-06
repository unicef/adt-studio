import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import { afterEach, describe, expect, it } from "vitest"
import { loadBookConfig, packageAdtWeb, readerSettingsFromConfig } from "@adt/pipeline"
import { exportAdt } from "../../export-service.js"
import { createBookStorage } from "@adt/storage"
import { strToU8, unzipSync, zipSync } from "fflate"
import { Hono } from "hono"
import { errorHandler } from "../../../middleware/error-handler.js"
import { createPackageRoutes } from "../../../routes/package.js"

import { readAdtBundle } from "../bundle-reader.js"
import { previewAdtRecoveryImport } from "../preview.js"
import { importAdtProject } from "../project-import.js"
import {
  makeBundleWithAddedCatalogStrings,
  makeBundleWithFillInTheBlankAnswers,
  makeCurrentBundleWithExternallyAddedPage,
  makeFixedLayoutBundle,
  renameInArchive,
  seedFromArchive,
  temporaryRoots,
} from "./fixtures.js"

// The PR #803 review asked for these two round trips end to end: import an
// exported ADT, export it again with the real packager, and check what comes
// out. The seed tests only check what is stored.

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
  fs.writeFileSync(path.join(dir, "tailwind_css.css"), "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n")
  // Fixed-layout pages load the runtime's auto-fit script from assets/.
  fs.writeFileSync(path.join(dir, "auto-fit.js"), "window.__ADT_AUTO_FIT__ = true;\n")
}

/** Import `archive`, export the new project again, and return the new archive. */
async function importThenExport(archive: Buffer): Promise<Buffer> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-reexport-"))
  temporaryRoots.push(root)
  const booksDir = path.join(root, "books")
  const webAssetsDir = path.join(root, "web-assets")
  fs.mkdirSync(booksDir)
  createWebAssets(webAssetsDir)

  const source = readAdtBundle(archive)
  const session = seedFromArchive(archive, booksDir)
  const bookDir = path.join(booksDir, session.label)
  const storage = createBookStorage(session.label, booksDir)
  try {
    await packageAdtWeb(storage, {
      bookDir,
      label: session.label,
      language: source.manifest.languages.source,
      outputLanguages: source.manifest.languages.output,
      title: source.title,
      webAssetsDir,
      // As the export service does: the book config's reader settings.
      ...readerSettingsFromConfig(loadBookConfig(session.label, booksDir)),
    })
  } finally {
    storage.close()
  }
  return Buffer.from(await new Response((await exportAdt(session.label, booksDir)).stream).arrayBuffer())
}

describe("import, then export again", () => {
  it.each([".storybook-page { color: red } }", ".storybook-page { color: red /* note"])("RAC-19: imports and rebuilds a supported bundle with a stylesheet syntax error: %s", async css => {
    const files = unzipSync(makeFixedLayoutBundle())
    files["content/tailwind_output.css"] = strToU8(css)
    files["assets/auto-fit.js"] = strToU8("window.__ADT_AUTO_FIT__ = true;")
    files["assets/base.bundle.local.js"] = strToU8("window.__ADT_TEST__ = true;")
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-reexport-css-"))
    temporaryRoots.push(root)
    const webAssetsDir = path.join(root, "web-assets")
    createWebAssets(webAssetsDir)
    const session = importAdtProject(Buffer.from(zipSync(files)), root)
    const app = new Hono().onError(errorHandler).route("/api", createPackageRoutes(root, webAssetsDir))
    const response = await app.request(`/api/books/${session.label}/package-adt`, { method: "POST" })
    expect(response.status, await response.clone().text()).toBe(200)
    const exported = Buffer.from(await new Response((await exportAdt(session.label, root)).stream).arrayBuffer())
    expect(readAdtBundle(exported).pageHtml["pg001_sec001.html"]).toContain("Ready for eruptions")
    expect(previewAdtRecoveryImport(exported).compatibility.supported).toBe(true)
  })

  // #1198: the reader's defaults and locks survive the round trip.
  it("keeps the reader's default and locked settings", async () => {
    const files = unzipSync(makeCurrentBundleWithExternallyAddedPage())
    const config = JSON.parse(new TextDecoder().decode(files["assets/config.json"]))
    files["assets/config.json"] = strToU8(JSON.stringify({
      ...config,
      defaultSettings: { dockLayout: { width: "full", position: "bottom", align: "spread" }, theme: "dark", iconSize: "md", reduceMotion: false },
      lockedSettings: ["dockLayout", "theme", "iconSize", "reduceMotion"],
    }))
    const exported = unzipSync(await importThenExport(Buffer.from(zipSync(files))))
    const exportedConfig = JSON.parse(new TextDecoder().decode(exported["assets/config.json"]))
    expect(exportedConfig.defaultSettings).toEqual({
      dockLayout: { width: "full", position: "bottom", align: "spread" },
      theme: "dark",
      iconSize: "md",
      reduceMotion: false,
    })
    expect(exportedConfig.lockedSettings).toEqual(["dockLayout", "theme", "iconSize", "reduceMotion"])
  })

  // #1198 review: the Preview stage's bundle reports its settings back and
  // the export lets them override the book's, so it must start from the
  // book's defaults, not the reader's built-in ones. Locks stay out, as in
  // the /adt-preview/ iframe, so every setting can still be changed there.
  it("builds the Preview stage's bundle with the book's reader defaults and no locks", async () => {
    const files = unzipSync(makeCurrentBundleWithExternallyAddedPage())
    const config = JSON.parse(new TextDecoder().decode(files["assets/config.json"]))
    files["assets/config.json"] = strToU8(JSON.stringify({
      ...config,
      defaultSettings: { dockLayout: { width: "compact", position: "top", align: "center" }, theme: "light", iconSize: "sm", reduceMotion: true },
      lockedSettings: ["theme"],
    }))
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-reexport-preview-settings-"))
    temporaryRoots.push(root)
    const webAssetsDir = path.join(root, "web-assets")
    createWebAssets(webAssetsDir)
    const session = importAdtProject(Buffer.from(zipSync(files)), root)
    const app = new Hono().onError(errorHandler).route("/api", createPackageRoutes(root, webAssetsDir))
    const response = await app.request(`/api/books/${session.label}/package-adt`, { method: "POST" })
    expect(response.status, await response.clone().text()).toBe(200)
    const previewConfig = JSON.parse(fs.readFileSync(path.join(root, session.label, "adt", "assets", "config.json"), "utf8"))
    expect(previewConfig.defaultSettings).toEqual({
      dockLayout: { width: "compact", position: "top", align: "center" },
      theme: "light",
      iconSize: "sm",
      reduceMotion: true,
    })
    expect(previewConfig).not.toHaveProperty("lockedSettings")
  })

  it("keeps a quiz's exported id instead of renumbering it by position (review #4)", async () => {
    // The reviewer's case: the book's only remaining quiz is qz002.
    const archive = renameInArchive(makeFixedLayoutBundle(), "qz001", "qz002")
    const exported = await importThenExport(archive)
    const bundle = readAdtBundle(exported)
    const source = bundle.manifest.languages.source

    const quizPages = bundle.pages.map((page) => page.section_id).filter((id) => id.startsWith("qz"))
    expect(quizPages).toEqual(["qz002"])
    const quizTextIds = Object.keys(bundle.texts[source]).filter((id) => id.startsWith("qz"))
    expect(quizTextIds).toContain("qz002_que")
    expect(quizTextIds.some((id) => id.startsWith("qz001"))).toBe(false)
    expect(bundle.texts[source].qz002_que).toBe("Which rock is molten?")
  })

  it("carries a standard activity's answer key into the exported page (review #6)", async () => {
    const exported = await importThenExport(makeBundleWithFillInTheBlankAnswers())
    const bundle = readAdtBundle(exported)
    const page = bundle.pageHtml["pg002_sec001.html"]

    expect(page).toContain("window.correctAnswers = JSON.parse(")
    const key = page.match(/window\.correctAnswers = JSON\.parse\('([^']*)'\)/)?.[1]
    expect(JSON.parse(key!.replace(/\\(.)/g, "$1"))).toEqual({ "item-1": "4", "item-2": 7 })

    // And the exported archive can be imported again.
    expect(previewAdtRecoveryImport(exported).compatibility).toEqual({ supported: true, issues: [] })
  })
})

// SPEC-0031: text added or edited after export keeps the companions written for
// it, and stale or deleted text never brings its companions back.
describe("SPEC-0031: imported catalog strings through export", () => {
  async function roundTrip(edited = true) {
    const exported = await importThenExport(makeBundleWithAddedCatalogStrings({ edited }))
    const files = unzipSync(exported)
    const read = (filePath: string) => JSON.parse(new TextDecoder().decode(files[filePath]))
    return { files, read, en: read("content/i18n/en/texts.json") as Record<string, string>, es: read("content/i18n/es/texts.json") as Record<string, string> }
  }

  it("AC-1: keeps the translation of text added after export", async () => {
    const { es } = await roundTrip()
    expect(es.pg001_n004).toBe("Los pájaros cantaron.")
  })

  it("AC-2: keeps the Easy Read of text added after export and its translation", async () => {
    const { en, es } = await roundTrip()
    expect(en.pg001_n004_easy_read).toBe("Birds sang softly.")
    expect(es.pg001_n004_easy_read).toBe("Los pájaros cantaron bajito.")
  })

  it("AC-3: keeps Easy Read whose base text is unchanged", async () => {
    const { en, es } = await roundTrip()
    expect(en.pg001_n001_easy_read).toBe("The sun came up.")
    expect(es.pg001_n001_easy_read).toBe("El sol salió.")
  })

  it("AC-7: keeps Easy Read edited with its base text, not its stale translation", async () => {
    const { en, es } = await roundTrip()
    expect(en.pg001_n005_easy_read).toBe("Pip climbed the tall hill.")
    expect(es).not.toHaveProperty("pg001_n005_easy_read")
    expect(es).not.toHaveProperty("pg001_n005")
    // Stale and deleted companions stay out too.
    expect(en).not.toHaveProperty("pg001_n002_easy_read")
    expect(es).not.toHaveProperty("pg001_n002_easy_read")
    expect(en).not.toHaveProperty("pg001_n003_easy_read")
    expect(es).not.toHaveProperty("pg001_n003_easy_read")
  })

  it("AC-9: keeps a quiz context label in every language", async () => {
    const { files, en, es } = await roundTrip()
    expect(en.qz001_ctx).toBe("Questions about page 1")
    expect(es.qz001_ctx).toBe("Preguntas sobre la página 1")
    const quizPage = new TextDecoder().decode(files["qz001.html"])
    expect(quizPage).toMatch(/data-id="qz001_ctx"[^>]*>\s*Questions about page 1/)
    expect(quizPage.indexOf('data-id="qz001_ctx"')).toBeLessThan(quizPage.indexOf('data-id="qz001_que"'))
    // The status line is not a label, and stays out (listed as not kept).
    expect(quizPage).not.toContain("qz001_fb")
    expect(en).not.toHaveProperty("qz001_fb")
  })

  it("AC-19: reader wording keys are not in the export", async () => {
    const { en, es } = await roundTrip()
    expect(en).not.toHaveProperty("multiple-choice-correct-answer")
    expect(es).not.toHaveProperty("multiple-choice-correct-answer")
  })

  it("AC-12: exports an edited or cleared quiz context label", async () => {
    const exportWith = async (context: string | undefined) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-0031-label-"))
      temporaryRoots.push(root)
      const booksDir = path.join(root, "books")
      const webAssetsDir = path.join(root, "web-assets")
      fs.mkdirSync(booksDir)
      createWebAssets(webAssetsDir)
      const archive = makeBundleWithAddedCatalogStrings()
      const session = seedFromArchive(archive, booksDir)
      const storage = createBookStorage(session.label, booksDir)
      try {
        const row = storage.getLatestNodeData("quiz-generation", "book")!
        const data = row.data as { quizzes: Array<{ context?: string }> }
        const [first, ...rest] = data.quizzes
        const { context: _old, ...withoutContext } = first
        storage.putNodeData("quiz-generation", "book", { ...data, quizzes: [context ? { ...withoutContext, context } : withoutContext, ...rest] })
        await packageAdtWeb(storage, {
          bookDir: path.join(booksDir, session.label),
          label: session.label,
          language: "en",
          outputLanguages: ["en", "es"],
          title: "Pip and the Sun",
          webAssetsDir,
        })
      } finally {
        storage.close()
      }
      const files = unzipSync(Buffer.from(await new Response((await exportAdt(session.label, booksDir)).stream).arrayBuffer()))
      const read = (filePath: string) => JSON.parse(new TextDecoder().decode(files[filePath]))
      return { page: new TextDecoder().decode(files["qz001.html"]), en: read("content/i18n/en/texts.json"), es: read("content/i18n/es/texts.json") }
    }
    const edited = await exportWith("Questions about the first page")
    expect(edited.en.qz001_ctx).toBe("Questions about the first page")
    expect(edited.page).toMatch(/data-id="qz001_ctx"[^>]*>\s*Questions about the first page/)
    const cleared = await exportWith(undefined)
    expect(cleared.page).not.toContain("qz001_ctx")
    expect(cleared.en).not.toHaveProperty("qz001_ctx")
    expect(cleared.es).not.toHaveProperty("qz001_ctx")
  })

  it("AC-14: keeps catalogs, fingerprints, audio maps and preloader consistent", async () => {
    const { files, read } = await roundTrip()
    const manifest = read("manifest.json")
    for (const language of ["en", "es"]) {
      const texts = read(`content/i18n/${language}/texts.json`) as Record<string, string>
      expect(Object.keys(manifest.frozen.textFingerprints[language]).sort()).toEqual(Object.keys(texts).sort())
      for (const id of Object.keys(texts)) {
        if (id.endsWith("_easy_read")) expect(texts).toHaveProperty(id.slice(0, -"_easy_read".length))
      }
      for (const name of ["audios.json", "speech_texts.json"]) {
        const map = files[`content/i18n/${language}/${name}`] ? read(`content/i18n/${language}/${name}`) as Record<string, string> : {}
        for (const id of Object.keys(map)) expect(texts).toHaveProperty(id)
      }
      const preloader = files["assets/offline-preloader.js"] ? new TextDecoder().decode(files["assets/offline-preloader.js"]) : ""
      const inline = preloader.match(/var INLINE = (\{.*?\});\n/s)
      expect(inline, "offline preloader with inlined catalogs").not.toBeNull()
      expect(JSON.parse(inline![1])[`./content/i18n/${language}/texts.json`]).toEqual(texts)
    }
  })

  it("AC-15: an untouched export round-trips with the same texts", async () => {
    const source = unzipSync(makeBundleWithAddedCatalogStrings({ edited: false }))
    const { read } = await roundTrip(false)
    for (const language of ["en", "es"]) {
      expect(read(`content/i18n/${language}/texts.json`)).toEqual(JSON.parse(new TextDecoder().decode(source[`content/i18n/${language}/texts.json`])))
    }
  })
})
