import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { parseReaderStylesheet, ReaderStylesheetError } from "../reader-runtime/stylesheet.js"
import { buildPreviewTailwindCss, buildTailwindCss } from "../tailwind.js"

const runtimeGlobals = fileURLToPath(new URL("../../../../apps/adt-runtime/src/styles/globals.css", import.meta.url))

let root: string
let marker: string
let pluginPath: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-reader-stylesheet-"))
  marker = path.join(root, "plugin-ran.txt")
  pluginPath = path.join(root, "evil-plugin.mjs").replace(/\\/g, "/")
  fs.writeFileSync(
    pluginPath,
    `import fs from "node:fs"\nfs.writeFileSync(${JSON.stringify(marker)}, String(process.pid))\nexport default function () {}\n`,
  )
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

function webAssets(): string {
  const dir = path.join(root, "assets")
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, "tailwind_css.css"), '@import "tailwindcss";\n')
  return dir
}

describe("reader stylesheet override", () => {
  it("accepts the base stylesheet the reader ships", async () => {
    await expect(parseReaderStylesheet(fs.readFileSync(runtimeGlobals, "utf8"))).resolves.toBeDefined()
  })

  it.each([
    ["@plugin", '@plugin "./x.js";'],
    ["@config", '@config "./tailwind.config.js";'],
    ["@source", '@source "/etc";'],
    ["@reference", '@reference "./other.css";'],
    ["@tailwind", "@tailwind utilities source(none);"],
    ["another @import", '@import "./other.css";'],
    ["an @import with options", '@import "tailwindcss" source("/etc");'],
    ["an escaped at-rule", '@\\70lugin "./x.js";'],
    ["an at-rule escaped after its first letters", '@pl\\75gin "./x.js";'],
    ["an at-rule ending in an escape", '@plugin\\ "./x.js";'],
    ["a nested at-rule escaped after its first letters", '@media screen { @pl\\75gin "./x.js"; }'],
    ["a nested @plugin", '@media screen { @plugin "./x.js"; }'],
    ["an upper-case @PLUGIN", '@PLUGIN "./x.js";'],
  ])("rejects %s", async (_name, css) => {
    await expect(parseReaderStylesheet(`@import "tailwindcss";\n${css}`)).rejects.toBeInstanceOf(ReaderStylesheetError)
  })

  it("names an at-rule escaped after its first letters as written", async () => {
    await expect(parseReaderStylesheet('@import "tailwindcss";\n@pl\\75gin "./x.js";')).rejects.toThrow(
      'escaped at-rule "@pl\\75gin" (line 2)',
    )
  })

  it("rejects CSS that does not parse", async () => {
    await expect(parseReaderStylesheet("body {")).rejects.toBeInstanceOf(ReaderStylesheetError)
  })

  it("AC-35: the test plugin runs when Tailwind compiles it unguarded", async () => {
    const postcss = (await import("postcss")).default
    const tailwindcss = (await import("@tailwindcss/postcss")).default
    await postcss([tailwindcss({ base: root })]).process(`@plugin "${pluginPath}";\n.x { color: red; }`, {
      from: path.join(root, "input.css"),
    })
    expect(fs.existsSync(marker)).toBe(true)
  }, 30_000)

  it("AC-35: a @plugin line in the override never loads its module, in preview or packaging", async () => {
    const assets = webAssets()
    const evil = `@import "tailwindcss";\n@plugin "${pluginPath}";\n`

    await expect(
      buildPreviewTailwindCss("<p>x</p>", assets, undefined, { inputCss: evil, bundlePath: path.join(assets, "none.js") }),
    ).rejects.toBeInstanceOf(ReaderStylesheetError)

    const adtDir = path.join(root, "adt")
    fs.mkdirSync(path.join(adtDir, "content"), { recursive: true })
    await expect(buildTailwindCss(adtDir, assets, undefined, evil)).rejects.toBeInstanceOf(ReaderStylesheetError)

    expect(fs.existsSync(marker)).toBe(false)
    expect(fs.existsSync(path.join(adtDir, "content", "tailwind_output.css"))).toBe(false)
  }, 30_000)

  it("compiles an allowed override, keeping its own rules", async () => {
    const adtDir = path.join(root, "adt")
    fs.mkdirSync(path.join(adtDir, "content"), { recursive: true })
    await buildTailwindCss(adtDir, webAssets(), undefined, '@import "tailwindcss";\n.reader-marker { color: red; }\n')
    expect(fs.readFileSync(path.join(adtDir, "content", "tailwind_output.css"), "utf8")).toContain(".reader-marker")
  }, 30_000)
})
