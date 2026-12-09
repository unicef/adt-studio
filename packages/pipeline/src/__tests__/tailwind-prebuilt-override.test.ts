import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { expect, it } from "vitest"
import { buildTailwindCss } from "../tailwind"

it("compiles the book CSS even when a leftover tailwind_output.css sits in the web assets dir", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-tailwind-leftover-"))
  try {
    const assets = path.join(root, "assets")
    const book = path.join(root, "book")
    fs.mkdirSync(assets)
    fs.mkdirSync(path.join(book, "content"), { recursive: true })
    fs.writeFileSync(path.join(book, "index.html"), '<div class="p-7">Book</div>')
    fs.writeFileSync(path.join(assets, "tailwind_css.css"), '@import "tailwindcss";')
    // A stale generic stylesheet left behind by an old pre-build must not be copied.
    fs.writeFileSync(path.join(assets, "tailwind_output.css"), ".stale-generic-rule{color:red}")

    await buildTailwindCss(book, assets)

    const css = fs.readFileSync(path.join(book, "content", "tailwind_output.css"), "utf8")
    expect(css).toContain(".p-7")
    expect(css).not.toContain("stale-generic-rule")
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}, 20_000)

it("copies the pre-built tailwind_output.css only inside the pkg sidecar runtime", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-tailwind-pkg-"))
  const processWithPkg = process as NodeJS.Process & { pkg?: unknown }
  try {
    const assets = path.join(root, "assets")
    const book = path.join(root, "book")
    fs.mkdirSync(assets)
    fs.mkdirSync(path.join(book, "content"), { recursive: true })
    fs.writeFileSync(path.join(book, "index.html"), '<div class="p-7">Book</div>')
    fs.writeFileSync(path.join(assets, "tailwind_output.css"), ".prebuilt-sidecar-rule{color:blue}")

    processWithPkg.pkg = {}
    await buildTailwindCss(book, assets)

    const css = fs.readFileSync(path.join(book, "content", "tailwind_output.css"), "utf8")
    expect(css).toContain("prebuilt-sidecar-rule")
  } finally {
    delete processWithPkg.pkg
    fs.rmSync(root, { recursive: true, force: true })
  }
}, 20_000)
