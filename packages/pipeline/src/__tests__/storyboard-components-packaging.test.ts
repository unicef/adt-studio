import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { JSDOM } from "jsdom"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createBookStorage } from "@adt/storage"
import type { StoryboardComponentDefinition } from "@adt/types"
import { packageEpub } from "../packaging/epub.js"
import { packagePnld } from "../packaging/pnld.js"
import { inspectReaderXml } from "../packaging/reader-xml.js"
import { packageAdtWeb, type PackageAdtWebOptions } from "../packaging/web.js"
import { packageWebpub } from "../packaging/webpub.js"
import {
  expandStoryboardComponents,
  projectStoryboardComponents,
  STORYBOARD_COMPONENT_REGISTRATION_SCRIPT,
} from "../storyboard-components.js"

const callout: StoryboardComponentDefinition = {
  key: "callout",
  tag: "adt-c-callout",
  category: "callout",
  description: "Tip box",
  sectionTypes: ["text_only"],
  roles: [],
  hostClasses: "block my-[13px]",
  template: '<aside class="rounded-[17px] p-6" data-part="frame"><slot name="heading"></slot><hr class="my-2" aria-hidden="true"><slot name="body"></slot></aside>',
  slots: [
    { name: "heading", description: "Title", required: true },
    { name: "body", description: "Text", required: true },
  ],
  variants: [{ name: "tip", description: "Yellow", parts: [{ part: "frame", classes: "bg-[#FFF4D6]" }] }],
  example: "",
}

const expansion = expandStoryboardComponents(
  '<section data-section-type="text_only" data-section-id="pg001_sec001"><adt-c-callout variant="tip"><h3 slot="heading" data-id="t1">Did you know?</h3><p slot="body"><span data-id="t2">Bees &amp; birds<br>dance.</span></p></adt-c-callout></section>',
  [callout],
)
const PLAIN = '<section data-section-type="text_only" data-section-id="pg002_sec001"><p data-id="t3">Plain page.</p></section>'

let root: string
let bookDir: string

const read = (...parts: string[]) => fs.readFileSync(path.join(bookDir, ...parts), "utf-8")

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "component-packaging-"))
  bookDir = path.join(root, "book")
  const webAssetsDir = path.join(root, "web")
  fs.mkdirSync(path.join(webAssetsDir, "libs/fontawesome/css"), { recursive: true })
  fs.writeFileSync(path.join(webAssetsDir, "libs/fontawesome/css/all.min.css"), ".icon{display:inline}")
  fs.writeFileSync(path.join(webAssetsDir, "fonts.css"), "body{font-family:serif}")
  fs.writeFileSync(path.join(webAssetsDir, "tailwind_css.css"), "@tailwind utilities;")
  for (const bundle of ["base.bundle.min.js", "base.bundle.local.js", "activities.bundle.local.js"]) fs.writeFileSync(path.join(webAssetsDir, bundle), "window.reader = true")
  const storage = createBookStorage("book", root)
  try {
    for (const [index, html] of [expansion.html, PLAIN].entries()) {
      const pageId = `pg00${index + 1}`
      storage.putExtractedPage({ pageId, pageNumber: index + 1, text: "Text", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 10, renderWidth: 10, renderHeight: 10 }, images: [], pageImage: { pageId, imageId: `${pageId}_page`, buffer: Buffer.from("png"), format: "png", hash: pageId, width: 10, height: 10 } })
      storage.putNodeData("page-sectioning", pageId, { reasoning: "", sections: [{ sectionId: `${pageId}_sec001`, sectionType: "text_only", nodes: [], backgroundColor: "#fff", textColor: "#000", pageNumber: index + 1, isPruned: false }] })
      storage.putNodeData("web-rendering", pageId, { sections: [{ sectionId: `${pageId}_sec001`, sectionIndex: 0, sectionType: "text_only", reasoning: "", html }] })
    }
    const options: PackageAdtWebOptions = { bookDir, label: "book", language: "en", outputLanguages: ["en"], title: "Book", webAssetsDir }
    await packageAdtWeb(storage, options)
    packageEpub(storage, options)
    packageWebpub(storage, options)
    packagePnld(storage, options)
  } finally {
    storage.close()
  }
}, 60_000)

afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

function expectProjectedHost(host: Element | null) {
  expect(host?.localName).toBe("div")
  expect(host?.getAttribute("class")).toBe("block my-[13px]")
  expect(host?.getAttribute("data-adt-component")).toBe("callout")
  expect(host?.getAttribute("data-adt-variant")).toBe("tip")
  expect(host?.querySelector('[data-part="frame"]')?.getAttribute("class")).toContain("bg-[#FFF4D6]")
  expect([...host!.querySelectorAll("[data-id]")].map((element) => element.getAttribute("data-id"))).toEqual(["t1", "t2"])
  expect(host?.textContent?.replace(/\s+/g, " ").trim()).toBe("Did you know?Bees & birdsdance.")
}

describe("AC-10: book components in exported packages", () => {
  it("the fixture is a valid expansion", () => {
    expect(expansion.errors).toEqual([])
    expect(expansion.html).toContain("<adt-c-callout")
  })

  it("web keeps the component element, registers it only where used and compiles its classes", () => {
    const page = read("adt", "pg001_sec001.html")
    expect(new JSDOM(page).window.document.querySelector("adt-c-callout [data-part='frame'] [data-id='t2']")).not.toBeNull()
    expect(page).toContain(STORYBOARD_COMPONENT_REGISTRATION_SCRIPT)
    expect(read("adt", "pg002_sec001.html")).not.toContain("adt-c-")
    const css = read("adt", "content", "tailwind_output.css")
    for (const rule of ["margin-block: 13px", "border-radius: 17px", ".block"]) expect(css).toContain(rule)
    expect(css.toLowerCase()).toMatch(/#fff4d6|255 244 214/)
  })

  it("EPUB is well-formed XHTML with native elements, the same classes and no component script", () => {
    const page = read("epub", "OEBPS", "pg001_sec001.xhtml")
    expect(page).not.toContain("adt-c-")
    expect(page).not.toContain("customElements")
    inspectReaderXml(page, (document) => {
      expect(document.namespaceURI).toBe("http://www.w3.org/1999/xhtml")
      expectProjectedHost(document.querySelector("[data-adt-component]"))
    })
    const css = read("epub", "OEBPS", "content", "tailwind_output.css")
    for (const rule of ["margin-block: 13px", "border-radius: 17px"]) expect(css).toContain(rule)
    const properties = (pageId: string) => read("epub", "OEBPS", "content.opf").match(new RegExp(`<item [^>]*href="${pageId}_sec001\\.xhtml"[^>]*?( properties="[^"]*")?/>`))?.[1]
    expect(properties("pg001")).toBe(properties("pg002"))
    const scripts = (pageId: string) => read("epub", "OEBPS", `${pageId}_sec001.xhtml`).match(/<script/g)?.length ?? 0
    expect(scripts("pg001")).toBe(scripts("pg002"))
  })

  it("PNLD uses native elements and carries no inline component script", () => {
    const page = read("pnld", "content", "pg001_sec001.html")
    expect(page).not.toContain("adt-c-")
    expect(page).not.toContain("customElements")
    expectProjectedHost(new JSDOM(page).window.document.querySelector("[data-adt-component]"))
    for (const rule of ["margin-block: 13px", "border-radius: 17px"]) expect(read("pnld", "resources", "styles", "tailwind_output.css")).toContain(rule)
  })

  it("WebPub stays HTML and keeps the element, its registration and its styles", () => {
    const page = read("webpub", "pg001_sec001.html")
    expect(page).toContain("<adt-c-callout")
    expect(page).toContain(STORYBOARD_COMPONENT_REGISTRATION_SCRIPT)
    expect(read("webpub", "content", "tailwind_output.css")).toContain("border-radius: 17px")
  })

  it("the projection is idempotent, keeps children and leaves pages without components alone", () => {
    const nested = '<adt-c-two-col class="grid"><div><adt-c-callout data-adt-component="callout" class="block"><p data-id="a">1 &lt; 2</p></adt-c-callout></div></adt-c-two-col>'
    const projected = projectStoryboardComponents(nested)
    expect(projected).toBe('<div class="grid"><div><div data-adt-component="callout" class="block"><p data-id="a">1 &lt; 2</p></div></div></div>')
    expect(projectStoryboardComponents(projected)).toBe(projected)
    expect(projectStoryboardComponents(PLAIN)).toBe(PLAIN)
  })
})