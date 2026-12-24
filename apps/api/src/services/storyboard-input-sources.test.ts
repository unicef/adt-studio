import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { createBookStorage, writeSectioningLifecycle, withBookWriter } from "@adt/storage"
import { prepareAndAdmitStoryboardOperation } from "@adt/pipeline"
import { storyboardInputSources } from "./storyboard-input-sources.js"

let root: string
const write = (file: string, value: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value) }
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "api-guide-binding-")) })
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })

it("uses actual book, configured uploaded, then bundled guide precedence and sibling templates", () => {
  const books = path.join(root, "books"), prompts = path.join(root, "prompts"), config = path.join(root, "config.yaml")
  const book = path.join(books, "book", "styleguides", "house.md")
  const uploaded = path.join(root, "uploaded", "house.md"), bundled = path.join(root, "assets", "styleguides", "house.md")
  vi.stubEnv("STYLEGUIDES_DIR", path.dirname(uploaded))
  write(book, "book guide"); write(uploaded, "uploaded guide"); write(bundled, "bundled guide")
  const source = storyboardInputSources(prompts, config, books, "book")
  expect(source.promptsDir).toBe(prompts)
  expect(source.templatesDir).toBe(path.join(root, "templates"))
  expect(source.resolveStyleguide("house")).toBe("book guide")
  expect(storyboardInputSources(prompts, config, books, "other").resolveStyleguide("house")).toBe("uploaded guide")
  fs.unlinkSync(book); expect(source.resolveStyleguide("house")).toBe("uploaded guide")
  fs.unlinkSync(uploaded); expect(source.resolveStyleguide("house")).toBe("bundled guide")
  fs.unlinkSync(bundled); expect(source.resolveStyleguide("house")).toBeUndefined()
})

it("binds guide-only edits to fresh receipts while the actual held engine consumes old guide content", async () => {
  const books = path.join(root, "books"), prompts = path.join(root, "prompts"), configPath = path.join(root, "config.yaml")
  write(configPath, "structure_types: {}\nrole_types: {}\ndefault_model: ollama:llama3\nstyleguide: house\npage_sectioning:\n  mode: page\n")
  write(path.join(prompts, "web_generation_html.liquid"), "Guide: {{ styleguide }}")
  const guide = path.join(books, "book", "styleguides", "house.md"); write(guide, "FIRST GUIDE")
  const storage = createBookStorage("book", books)
  try {
    storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 1, pageHeight: 1, renderWidth: 1, renderHeight: 1 }, images: [], pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 1, height: 1, format: "png" } })
    storage.putNodeData("page-sectioning", "p1", { reasoning: "", sections: [{ sectionId: "p1_sec001", sectionType: "text", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }] }] })
    writeSectioningLifecycle(path.join(books, "book"), "page", true)
    const source = storyboardInputSources(prompts, configPath, books, "book")
    storage.putNodeData("image-filtering", "p1", { images: [] })
    await withBookWriter(path.join(books, "book"), async () => {
      const open = () => prepareAndAdmitStoryboardOperation({ storage, label: "book", booksDir: books, configPath, inputSources: source })
      const held = await open()
      try {
        const receipt = held.publication.admission.snapshot.inputReceipt
        const input = held.preparePage("p1")
        write(guide, "SECOND GUIDE")
        const fresh = await open()
        try {
          expect(fresh.publication.admission.snapshot.inputReceipt).not.toBe(receipt)
          const render = (operation: typeof held, styleguide: string | undefined) => operation.dependencies.promptEngine.renderText("web_generation_html", { styleguide }, { modelId: operation.publication.captured.config.default_model })
          expect(await render(held, input.styleguide)).toBe("Guide: FIRST GUIDE")
          expect(await render(fresh, fresh.preparePage("p1").styleguide)).toBe("Guide: SECOND GUIDE")
        } finally { fresh.dispose() }
      } finally { held.dispose() }
      const base = "structure_types: {}\nrole_types: {}\ndefault_model: ollama:llama3\npage_sectioning:\n  mode: page\n"
      write(path.join(root, "templates", "plain.liquid"), "plain template")
      const read = vi.spyOn(fs, "readFileSync")
      for (const extra of ["", "styleguide: house\ndefault_render_strategy: fixed\nrender_strategies:\n  fixed:\n    render_type: fixed_layout\n", "styleguide: house\ndefault_render_strategy: plain\nrender_strategies:\n  plain:\n    render_type: template\n    config:\n      template: plain\n"]) {
        write(configPath, base + extra)
        const operation = await open()
        try { expect(operation.publication.captured.styleguide.content).toBeUndefined() }
        finally { operation.dispose() }
      }
      expect(read.mock.calls.filter(([file]) => String(file) === guide)).toHaveLength(0)
    })
  } finally { storage.close() }
})
