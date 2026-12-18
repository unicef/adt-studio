import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { createBookStorage } from "@adt/storage"
import { createAdtPreviewRoutes } from "./adt-preview.js"

function putReadyCoreTts(
  storage: ReturnType<typeof createBookStorage>,
  ...ids: string[]
): void {
  const page = storage.getPages()[0]
  const rendered = storage.getLatestNodeData("web-rendering", page.pageId)!.data as { sections: Array<{ html: string }> }
  rendered.sections[0].html = rendered.sections[0].html.replace("</section>", ids.map((id) => `<p data-id="${id}">${id}</p>`).join("") + "</section>")
  storage.putNodeData("web-rendering", page.pageId, rendered)
  const audioDir = path.join(storage.bookDir, "audio", "en")
  fs.mkdirSync(audioDir, { recursive: true })
  for (const id of ids) for (const suffix of ["", "--secondary"]) fs.writeFileSync(path.join(audioDir, `${id}${suffix}.mp3`), "playable-fixture")
  storage.putNodeData("core-tts-catalog", "en", {
    language: "en",
    entries: ids.map((id) => ({
      id,
      displayText: id,
      speechText: id,
      changed: false,
      transformations: [],
      status: "ready",
      generation: {
        mode: "unchanged",
        generatedAt: "2026-01-01T00:00:00.000Z",
        enabledTransformations: [],
        sourceTextHash: "source",
        contextHash: "context",
      },
    })),
    generatedAt: "2026-01-01T00:00:00.000Z",
  })
}

describe("ADT preview routes", () => {
  let tmpDir: string
  let webAssetsDir: string
  const label = "preview-book"

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-preview-route-"))
    webAssetsDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-preview-assets-"))
    fs.writeFileSync(path.join(webAssetsDir, "base.bundle.min.js"), "console.log('ok')")

    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putExtractedPage({
        pageId: `${label}_p1`,
        pageNumber: 1,
        text: "Page one",
        pageImage: {
          imageId: `${label}_p1_page`,
          buffer: Buffer.from("fake-png-data"),
          format: "png",
          hash: "hash-1",
          width: 100,
          height: 100,
        },
        images: [],
      })

      storage.putNodeData("metadata", "book", {
        title: "Preview Book",
        language_code: "en",
        reasoning: "test",
      })
      storage.putNodeData("config", "book", { language: "en" })
      storage.putNodeData("page-sectioning", `${label}_p1`, {
        reasoning: "ok",
        sections: [
          {
            sectionId: `${label}_p1_sec001`,
            sectionType: "content",
            backgroundColor: "#fff",
            textColor: "#000",
            pageNumber: 1,
            isPruned: false,
            nodes: [],
          },
          {
            sectionId: `${label}_p1_sec002`,
            sectionType: "content",
            backgroundColor: "#fff",
            textColor: "#000",
            pageNumber: 1,
            isPruned: false,
            nodes: [
              {
                nodeId: `${label}_p1_n001`,
                isPruned: false,
                structure: "image_group",
                children: [
                  { nodeId: "hero-image", isPruned: false, role: "image" },
                ],
              },
              {
                nodeId: `${label}_p1_n002`,
                isPruned: false,
                structure: "image_group",
                children: [
                  { nodeId: "hero-image-duplicate", isPruned: false, role: "image" },
                ],
              },
            ],
          },
        ],
      })
      storage.putNodeData("image-captioning", `${label}_p1`, {
        captions: [
          { imageId: "hero-image", caption: "Preview hero image" },
          { imageId: "hero-image-duplicate", caption: "Preview hero image" },
        ],
      })
      storage.putNodeData("web-rendering", `${label}_p1`, {
        sections: [
          {
            sectionIndex: 0,
            sectionType: "content",
            reasoning: "ok",
            html: `<section data-section-id="${label}_p1_sec001"><p>First section body</p></section>`,
          },
          {
            sectionIndex: 1,
            sectionType: "content",
            reasoning: "ok",
            html: `<section role="article" data-section-id="${label}_p1_sec002"><img data-id="hero-image" src="/api/books/${label}/images/hero-image"><img data-id="hero-image-duplicate" src="/api/books/${label}/images/hero-image-duplicate"><p>Second section body</p></section>`,
          },
        ],
      })
    } finally {
      storage.close()
    }
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    fs.rmSync(webAssetsDir, { recursive: true, force: true })
  })

  it("returns no imported presentation assets for a regular project", async () => {
    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir)
    const response = await app.request(`/books/${label}/adt-preview/assets/imported-presentation.json`)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      stylesheets: [],
      scripts: [],
      contentClasses: [],
    })
  })

  it("auto-builds base.bundle.min.js by invoking apps/adt-runtime/build.config.mjs when stale", async () => {
    // The preview route resolves `apps/adt-runtime/build.config.mjs` relative
    // to `<webAssetsDir>/../../`. To exercise the auto-build path we lay out
    // a fake monorepo root that mirrors that resolution.
    const monorepoTmp = fs.mkdtempSync(path.join(os.tmpdir(), "adt-preview-monorepo-"))
    const fakeWebAssets = path.join(monorepoTmp, "assets", "adt")
    const runtimeDir = path.join(monorepoTmp, "apps", "adt-runtime")
    const runtimeSrc = path.join(runtimeDir, "src")
    fs.mkdirSync(fakeWebAssets, { recursive: true })
    fs.mkdirSync(runtimeSrc, { recursive: true })
    // Reuse the same book storage layout in the new webAssetsDir
    fs.writeFileSync(path.join(runtimeSrc, "boot.tsx"), "// fake source")
    // Fake build script writes the bundle into the expected location
    fs.writeFileSync(
      path.join(runtimeDir, "build.config.mjs"),
      [
        "import fs from 'node:fs'",
        "import path from 'node:path'",
        "import { fileURLToPath } from 'node:url'",
        "const __dirname = path.dirname(fileURLToPath(import.meta.url))",
        "const outDir = path.resolve(__dirname, '../../assets/adt')",
        "fs.mkdirSync(outDir, { recursive: true })",
        "fs.writeFileSync(path.join(outDir, 'base.bundle.min.js'), '/* auto-built */')",
      ].join("\n"),
    )

    try {
      const app = createAdtPreviewRoutes(tmpDir, fakeWebAssets, path.resolve(process.cwd(), "config.yaml"))
      const res = await app.request(`/books/${label}/adt-preview/assets/base.bundle.min.js`)

      expect(res.status).toBe(200)
      const bundlePath = path.join(fakeWebAssets, "base.bundle.min.js")
      expect(fs.existsSync(bundlePath)).toBe(true)
      expect(fs.readFileSync(bundlePath, "utf-8")).toContain("auto-built")
    } finally {
      fs.rmSync(monorepoTmp, { recursive: true, force: true })
    }
  })

  /** A fake monorepo root laid out the way the asset route resolves it. */
  function makeFakeMonorepo(withBuildScript: boolean) {
    const monorepoTmp = fs.mkdtempSync(path.join(os.tmpdir(), "adt-preview-monorepo-"))
    const fakeWebAssets = path.join(monorepoTmp, "assets", "adt")
    const runtimeDir = path.join(monorepoTmp, "apps", "adt-runtime")
    fs.mkdirSync(fakeWebAssets, { recursive: true })
    fs.mkdirSync(path.join(runtimeDir, "src"), { recursive: true })
    fs.writeFileSync(path.join(runtimeDir, "src", "boot.tsx"), "// fake source")
    if (withBuildScript) {
      fs.writeFileSync(
        path.join(runtimeDir, "build.config.mjs"),
        [
          "import fs from 'node:fs'",
          "import path from 'node:path'",
          "import { fileURLToPath } from 'node:url'",
          "const __dirname = path.dirname(fileURLToPath(import.meta.url))",
          "const outDir = path.resolve(__dirname, '../../assets/adt')",
          "fs.mkdirSync(outDir, { recursive: true })",
          "fs.writeFileSync(path.join(outDir, 'base.bundle.min.js'), '/* auto-built */')",
        ].join("\n"),
      )
    }
    return { monorepoTmp, fakeWebAssets }
  }

  function withResourcesZip<T>(value: string, run: () => Promise<T>): Promise<T> {
    const previous = process.env.ADT_RESOURCES_ZIP
    process.env.ADT_RESOURCES_ZIP = value
    return run().finally(() => {
      if (previous === undefined) delete process.env.ADT_RESOURCES_ZIP
      else process.env.ADT_RESOURCES_ZIP = previous
    })
  }

  it("rebuilds the runtime bundle in desktop dev, where ADT_RESOURCES_ZIP is set", async () => {
    // Electron sets ADT_RESOURCES_ZIP on every start, dev included, so gating
    // the rebuild on it meant desktop dev never picked up a runtime edit
    // (#1319). The build script being present is what allows a build here.
    const { monorepoTmp, fakeWebAssets } = makeFakeMonorepo(true)
    try {
      await withResourcesZip(path.join(monorepoTmp, "adt-resources.zip"), async () => {
        const app = createAdtPreviewRoutes(tmpDir, fakeWebAssets, path.resolve(process.cwd(), "config.yaml"))
        const res = await app.request(`/books/${label}/adt-preview/assets/base.bundle.min.js`)

        expect(res.status).toBe(200)
        expect(fs.readFileSync(path.join(fakeWebAssets, "base.bundle.min.js"), "utf-8")).toContain(
          "auto-built",
        )
      })
    } finally {
      fs.rmSync(monorepoTmp, { recursive: true, force: true })
    }
  })

  it("does not build when the runtime build script is absent (packaged app)", async () => {
    const { monorepoTmp, fakeWebAssets } = makeFakeMonorepo(false)
    try {
      await withResourcesZip(path.join(monorepoTmp, "adt-resources.zip"), async () => {
        const app = createAdtPreviewRoutes(tmpDir, fakeWebAssets, path.resolve(process.cwd(), "config.yaml"))
        const res = await app.request(`/books/${label}/adt-preview/assets/base.bundle.min.js`)

        expect(res.status).toBe(404)
        expect(fs.existsSync(path.join(fakeWebAssets, "base.bundle.min.js"))).toBe(false)
      })
    } finally {
      fs.rmSync(monorepoTmp, { recursive: true, force: true })
    }
  })

  it("renders the requested section id instead of falling back to the first section", async () => {
    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const res = await app.request(`/books/${label}/adt-preview/${label}_p1_sec002.html`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain("Second section body")
    expect(html).not.toContain("First section body")
  })

  // The page route serves a book with a right-to-left language through the
  // direction-neutral rewrite (SPEC-0024); the stylesheet has to cover the
  // classes that rewrite introduces, or the page loses its alignment and floats.
  it("AC-15: the preview stylesheet covers the classes the direction-neutral rewrite introduces", async () => {
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("web-rendering", `${label}_p1`, {
        sections: [
          {
            sectionIndex: 0,
            sectionType: "content",
            reasoning: "ok",
            html: `<section data-section-id="${label}_p1_sec001"><aside class="float-right ml-8">Note</aside><p class="text-right">Body</p></section>`,
          },
        ],
      })
    } finally {
      storage.close()
    }
    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const cssUrl = `/books/${label}/adt-preview/content/tailwind_output.css`

    // No right-to-left language: the page is served as stored.
    const leftToRightOnly = await (await app.request(cssUrl)).text()
    expect(leftToRightOnly).toContain(".text-right")
    expect(leftToRightOnly).not.toContain(".text-end")

    // Adding one changes what is served without changing any stored node.
    fs.writeFileSync(path.join(tmpDir, label, "config.yaml"), "output_languages:\n  - en\n  - ur\n")
    const withRightToLeft = await (await app.request(cssUrl)).text()
    for (const rule of [".text-end", ".float-end", ".ms-8"]) expect(withRightToLeft).toContain(rule)
    // The Storyboard still shows the stored HTML.
    for (const rule of [".text-right", ".float-right", ".ml-8"]) expect(withRightToLeft).toContain(rule)
  }, 30_000)

  it("returns 404 for unknown section ids on an existing page", async () => {
    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const res = await app.request(`/books/${label}/adt-preview/${label}_p1_sec999.html`)

    expect(res.status).toBe(404)
  })

  it("resolves a stored legacy `_sN` section id", async () => {
    // Books upgraded from a version whose agent tools minted `_sN` ids still
    // store them, and the UI builds the preview URL from the stored id. The
    // section is still matched exactly — only the owner-page parse is widened.
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("page-sectioning", `${label}_p1`, {
        reasoning: "ok",
        sections: [
          {
            sectionId: `${label}_p1_sec001`,
            sectionType: "content",
            backgroundColor: "#fff",
            textColor: "#000",
            pageNumber: 1,
            isPruned: false,
            nodes: [],
          },
          {
            sectionId: `${label}_p1_s2`,
            sectionType: "content",
            backgroundColor: "#fff",
            textColor: "#000",
            pageNumber: 1,
            isPruned: false,
            nodes: [],
          },
        ],
      })
      const rendering = storage.getLatestNodeData("web-rendering", `${label}_p1`)!.data as { sections: Array<{ sectionIndex: number; sectionId?: string; html: string }> }
      rendering.sections[1].sectionId = `${label}_p1_s2`
      rendering.sections[1].html = rendering.sections[1].html.replace(`${label}_p1_sec002`, `${label}_p1_s2`)
      storage.putNodeData("web-rendering", `${label}_p1`, rendering)
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const res = await app.request(`/books/${label}/adt-preview/${label}_p1_s2.html`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain("Second section body")
    expect(html).not.toContain("First section body")
  })


  it("applies shared section-role cleanup and image alt fallbacks in preview output", async () => {
    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const res = await app.request(`/books/${label}/adt-preview/${label}_p1_sec002.html`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).not.toContain('role="article"')
    expect(html).toContain('data-id="hero-image" src="/api/books/preview-book/images/hero-image" alt="Preview hero image"')
    expect(html).toContain('data-id="hero-image-duplicate" src="/api/books/preview-book/images/hero-image-duplicate" alt=""')
  })

  it.each([{ captions: [] }, { captions: [{ imageId: "hero-image", caption: "  " }] }])(
    "does not expose renderer alt when its stored caption is missing or blank (%j)",
    async ({ captions }) => {
      const storage = createBookStorage(label, tmpDir)
      try {
        const row = storage.getLatestNodeData("web-rendering", `${label}_p1`)!
        const data = row.data as { sections: Array<{ html: string }> }
        data.sections[1].html = data.sections[1].html.replace('<img data-id="hero-image"', '<img alt="Stale renderer description" data-id="hero-image"')
        storage.putNodeData("web-rendering", `${label}_p1`, data)
        storage.putNodeData("image-captioning", `${label}_p1`, { captions })
      } finally {
        storage.close()
      }
      const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
      const res = await app.request(`/books/${label}/adt-preview/${label}_p1_sec002.html`)
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).toContain('alt="" data-id="hero-image"')
      expect(html).not.toContain("Stale renderer description")
    },
  )

  it("hides decorative images from assistive tech in preview output", async () => {
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("image-captioning", `${label}_p1`, {
        captions: [
          { imageId: "hero-image", caption: "", decorative: true },
          { imageId: "hero-image-duplicate", caption: "Preview hero image" },
        ],
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const res = await app.request(`/books/${label}/adt-preview/${label}_p1_sec002.html`)

    expect(res.status).toBe(200)
    const html = await res.text()
    // Decorative image: empty alt, presentation role, hidden from a11y tree.
    expect(html).toMatch(/data-id="hero-image"[^>]*\srole="presentation"/)
    expect(html).toMatch(/data-id="hero-image"[^>]*\saria-hidden="true"/)
    // Non-decorative image still gets its caption as alt.
    expect(html).toContain('data-id="hero-image-duplicate" src="/api/books/preview-book/images/hero-image-duplicate" alt="Preview hero image"')
  })

  it("preserves preview image-alt cleanup while converting latex to mathml", async () => {
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("web-rendering", `${label}_p1`, {
        sections: [
          {
            sectionIndex: 0,
            sectionType: "content",
            reasoning: "ok",
            html: `<section data-section-id="${label}_p1_sec001"><p>First section body</p></section>`,
          },
          {
            sectionIndex: 1,
            sectionType: "content",
            reasoning: "ok",
            html: `<section role="article" data-section-id="${label}_p1_sec002"><img data-id="hero-image" src="/api/books/${label}/images/hero-image"><p>The area is $\pi r^2$</p></section>`,
          },
        ],
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const res = await app.request(`/books/${label}/adt-preview/${label}_p1_sec002.html`)

    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).not.toContain('role="article"')
    expect(html).toContain('alt="Preview hero image"')
    expect(html).toContain('<math')
  })

  it("serves texts.json catalog entries with LaTeX converted to MathML", async () => {
    // The runtime reapplies texts.json to every [data-id] element on boot and
    // whenever activity mode re-runs translations. If the catalog holds raw
    // LaTeX, that swap replaces the already-rendered MathML in the section
    // HTML with LaTeX source.
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("web-rendering", `${label}_p1`, {
        sections: [
          {
            sectionIndex: 0,
            sectionType: "activity_multiple_choice",
            reasoning: "ok",
            html: `<section data-section-id="${label}_p1_sec001"><div data-id="pg001_tx001">\\dfrac{2}{5} + \\dfrac{3}{9}</div><p data-id="pg001_tx002">Just plain prose.</p></section>`,
          },
        ],
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const res = await app.request(`/books/${label}/adt-preview/content/i18n/en/texts.json`)

    expect(res.status).toBe(200)
    const texts = await res.json() as Record<string, string>
    expect(texts.pg001_tx001).toContain("<math")
    expect(texts.pg001_tx001).not.toContain("\\dfrac")
    expect(texts.pg001_tx002).toBe("Just plain prose.")
  })

  it("confines preview audio to the book's language directory", async () => {
    const audioDir = path.join(tmpDir, label, "audio", "en")
    fs.mkdirSync(audioDir, { recursive: true })
    fs.writeFileSync(path.join(audioDir, "sample.mp3"), "audio")
    fs.writeFileSync(path.join(tmpDir, "outside.txt"), "outside book")

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))

    const valid = await app.request(
      `/books/${label}/adt-preview/content/i18n/en/audio/sample.mp3`,
    )
    expect(valid.status).toBe(200)
    expect(await valid.text()).toBe("audio")

    const traversal = await app.request(
      `/books/${label}/adt-preview/content/i18n/..%2f..%2f/audio/outside.txt`,
    )
    expect(traversal.status).toBe(400)
  })

  it("uses display fallback for failed preparation and preserves manual speech", async () => {
    const storage = createBookStorage(label, tmpDir)
    try {
      putReadyCoreTts(storage, "pg001_tx001", "pg001_tx002")
      storage.putNodeData("core-tts-catalog", "en", {
        language: "en",
        entries: [
          {
            id: "pg001_tx001",
            displayText: "$x^2$",
            speechText: "x squared",
            changed: true,
            transformations: ["latex-to-speech"],
            status: "ready",
            generation: {
              mode: "manual",
              generatedAt: "2026-01-01T00:00:00.000Z",
              enabledTransformations: ["latex-to-speech"],
              sourceTextHash: "source",
              contextHash: "context",
            },
          },
          {
            id: "pg001_tx002",
            displayText: "$x^2$",
            speechText: null,
            changed: false,
            transformations: ["latex-to-speech"],
            status: "failed",
            failureReason: "Raw LaTeX remained",
            generation: {
              mode: "generated",
              generatedAt: "2026-01-01T00:00:00.000Z",
              enabledTransformations: ["latex-to-speech"],
              sourceTextHash: "source",
              contextHash: "context",
            },
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      const primaryEntries = ["pg001_tx001", "pg001_tx002"].map((textId) => ({
          textId,
          language: "en",
          fileName: `${textId}.mp3`,
          voice: "alloy",
          model: "gpt-4o-mini-tts",
          cached: false,
        }))
      storage.putNodeData("tts", "en", {
        entries: [
          ...primaryEntries,
          {
            ...primaryEntries[0],
            fileName: "pg001_tx001--secondary.mp3",
            voice: "shimmer",
            voiceSlot: "secondary",
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const speechRes = await app.request(`/books/${label}/adt-preview/content/i18n/en/speech_texts.json`)
    const audioRes = await app.request(`/books/${label}/adt-preview/content/i18n/en/audios.json`)
    const manifestRes = await app.request(`/books/${label}/adt-preview/content/i18n/en/element_audio.json`)

    expect(await speechRes.json()).toMatchObject({ pg001_tx001: "x squared", pg001_tx002: "pg001_tx002" })
    expect(await audioRes.json()).toEqual({ pg001_tx001: "pg001_tx001.mp3", pg001_tx002: "pg001_tx002.mp3" })
    // A book without authored audio still serves the optional manifest.
    expect(await manifestRes.json()).toEqual([])
  })

  it("AC-2/AC-11/AC-20: publishes authored element audio under the element id and lists it in element_audio.json", async () => {
    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      "speech:\n  word_highlighting: true\n",
    )
    const storage = createBookStorage(label, tmpDir)
    try {
      putReadyCoreTts(storage, "pg001_im001_audio", "pg001_im001_easy_read", "pg001_im001")
      storage.putNodeData("element-audio", `${label}_p1`, {
        entries: [{ nodeId: "pg001_im001", text: "Mago" }],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      storage.putNodeData("tts", "en", {
        entries: [
          {
            textId: "pg001_im001_audio",
            language: "en",
            fileName: "pg001_im001_audio.mp3",
            voice: "alloy",
            model: "gpt-4o-mini-tts",
            cached: false,
          },
          {
            textId: "pg001_im001_easy_read",
            language: "en",
            fileName: "pg001_im001_easy_read.mp3",
            voice: "alloy",
            model: "gpt-4o-mini-tts",
            cached: false,
          },
          {
            // The caption entry is written after the authored one: the
            // post-pass, not the order, decides the winner (AC-18).
            textId: "pg001_im001",
            language: "en",
            fileName: "pg001_im001.mp3",
            voice: "alloy",
            model: "gpt-4o-mini-tts",
            cached: false,
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      storage.putNodeData("tts-timestamps", "en", {
        entries: {
          pg001_im001_audio: {
            textId: "pg001_im001_audio",
            language: "en",
            duration: 0.5,
            words: [{ word: "Mago", start: 0, end: 0.5 }],
          },
        },
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const speech = await app.request(`/books/${label}/adt-preview/content/i18n/en/speech_texts.json`)
    const audios = await app.request(`/books/${label}/adt-preview/content/i18n/en/audios.json`)
    const manifest = await app.request(`/books/${label}/adt-preview/content/i18n/en/element_audio.json`)
    const timecodes = await app.request(`/books/${label}/adt-preview/content/i18n/en/timecode/timecode_output.json`)

    const speechBody = await speech.json() as Record<string, string>
    expect(speechBody).toMatchObject({ pg001_im001: "pg001_im001_audio" })
    expect(speechBody.pg001_im001_easy_read).toBeUndefined()
    expect(await audios.json()).toEqual({ pg001_im001: "pg001_im001_audio.mp3" })
    expect(await manifest.json()).toEqual(["pg001_im001"])
    // Authored scripts use block highlight: no word timecodes, like the bundle.
    expect(await timecodes.json()).toEqual({})

    // The authored ids are speech-only in the preview too (PR 3 parity).
    const texts = await app.request(`/books/${label}/adt-preview/content/i18n/en/texts.json`)
    const textsBody = await texts.json() as Record<string, string>
    expect(textsBody.pg001_im001_audio).toBeUndefined()
    // The element's own easy-read caption is not the authored script.
    expect(textsBody.pg001_im001_easy_read).toBe("pg001_im001_easy_read")

    // An explicit mute leaves no authored playable key and no trigger
    // (AC-21); the element falls back to its caption audio and text.
    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      "speech:\n  word_highlighting: true\n  excluded_text_ids:\n    - pg001_im001_audio\n",
    )
    expect(
      await (await app.request(`/books/${label}/adt-preview/content/i18n/en/element_audio.json`)).json(),
    ).toEqual([])
    expect(
      await (await app.request(`/books/${label}/adt-preview/content/i18n/en/audios.json`)).json(),
    ).toEqual({
      pg001_im001: "pg001_im001.mp3",
      pg001_im001_easy_read: "pg001_im001_easy_read.mp3",
    })
    const mutedSpeech = await (await app.request(`/books/${label}/adt-preview/content/i18n/en/speech_texts.json`)).json() as Record<string, string>
    expect(mutedSpeech).toMatchObject({
      pg001_im001: "pg001_im001",
      pg001_im001_easy_read: "pg001_im001_easy_read",
    })
    // The bundle omits the synthetic key when its audio is muted; mirror it.
    expect(mutedSpeech.pg001_im001_audio).toBeUndefined()
  })

  it("AC-21: lists no element in element_audio.json when the authored audio is not published", async () => {
    const storage = createBookStorage(label, tmpDir)
    try {
      putReadyCoreTts(storage, "pg001_im001_audio", "pg001_im001")
      storage.putNodeData("element-audio", `${label}_p1`, {
        entries: [{ nodeId: "pg001_im001", text: "Mago" }],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      // The script has a tts row but its audio file is gone, so nothing is
      // published and the manifest must not advertise a trigger (AC-10).
      for (const suffix of ["", "--secondary"]) {
        fs.rmSync(path.join(storage.bookDir, "audio", "en", `pg001_im001_audio${suffix}.mp3`))
      }
      storage.putNodeData("tts", "en", {
        entries: ["pg001_im001_audio", "pg001_im001"].map((textId) => ({
          textId,
          language: "en",
          fileName: `${textId}.mp3`,
          voice: "alloy",
          model: "gpt-4o-mini-tts",
          cached: false,
        })),
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const manifest = await app.request(`/books/${label}/adt-preview/content/i18n/en/element_audio.json`)
    expect(await manifest.json()).toEqual([])
    // The element keeps its own caption audio.
    const audios = await app.request(`/books/${label}/adt-preview/content/i18n/en/audios.json`)
    expect(await audios.json()).toEqual({ pg001_im001: "pg001_im001.mp3" })
  })

  it("AC-20: serves an empty element_audio.json for a language with no authored entry, even if a script exists", async () => {
    const storage = createBookStorage(label, tmpDir)
    try {
      putReadyCoreTts(storage, "pg001_im001_audio", "pg001_im001")
      storage.putNodeData("element-audio", `${label}_p1`, {
        entries: [{ nodeId: "pg001_im001", text: "Mago" }],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      // Only the caption has audio in this language.
      storage.putNodeData("tts", "en", {
        entries: [{
          textId: "pg001_im001",
          language: "en",
          fileName: "pg001_im001.mp3",
          voice: "alloy",
          model: "gpt-4o-mini-tts",
          cached: false,
        }],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const manifest = await app.request(`/books/${label}/adt-preview/content/i18n/en/element_audio.json`)
    expect(await manifest.json()).toEqual([])
    // No audio was written for the script, so its speech is not published
    // either: the element keeps its caption text.
    const speech = await (await app.request(`/books/${label}/adt-preview/content/i18n/en/speech_texts.json`)).json() as Record<string, string>
    expect(speech.pg001_im001).toBe("pg001_im001")
    expect(speech.pg001_im001_audio).toBeUndefined()
  })

  // The preview manifest must resolve narrator names exactly the way the
  // packaged bundle does — otherwise the Speech view shows an opaque voice ID
  // for a voice the export names properly.
  describe("audio_voices.json", () => {
    const requestManifest = async () => {
      const app = createAdtPreviewRoutes(
        tmpDir,
        webAssetsDir,
        path.resolve(process.cwd(), "config.yaml"),
      )
      return app.request(`/books/${label}/adt-preview/content/i18n/en/audio_voices.json`)
    }

    const putTts = (entries: Record<string, unknown>[]) => {
      fs.writeFileSync(path.join(tmpDir, label, "config.yaml"), "speech:\n  secondary_voices:\n    en:\n      provider: openai\n      voice: shimmer\n")
      const storage = createBookStorage(label, tmpDir)
      try {
        putReadyCoreTts(storage, "pg001_tx001")
        storage.putNodeData("tts", "en", {
          entries,
          generatedAt: "2026-01-01T00:00:00.000Z",
        })
      } finally {
        storage.close()
      }
    }

    const primary = {
      textId: "pg001_tx001",
      language: "en",
      fileName: "pg001_tx001.mp3",
      voice: "QK4xDwo9ESPHA4JNUpX3",
      model: "eleven_multilingual_v2",
      provider: "elevenlabs",
      cached: false,
    }
    const secondary = {
      textId: "pg001_tx001",
      language: "en",
      fileName: "pg001_tx001--secondary.mp3",
      voice: "shimmer",
      voiceLabel: "Mateo",
      voiceSlot: "secondary",
      model: "gpt-4o-mini-tts",
      cached: false,
    }

    it("names an unlabelled ElevenLabs voice from the shipped voice names", async () => {
      putTts([primary, secondary])

      const body = await (await requestManifest()).json()

      expect(body.voices.primary.label).toBe("Tomás")
      expect(body.voices.secondary.label).toBe("Mateo")
      expect(body.voices.primary.audios).toEqual({ pg001_tx001: "pg001_tx001.mp3" })
      expect(body.voices.secondary.audios).toEqual({
        pg001_tx001: "pg001_tx001--secondary.mp3",
      })
    })

    // An OpenAI primary, so the only thing under test is the manual entry —
    // "alloy" has no shipped-name mapping to mask a regression.
    it("does not let a manual upload rename the narrator", async () => {
      const openaiPrimary = {
        ...primary,
        voice: "alloy",
        model: "gpt-4o-mini-tts",
        provider: "openai",
      }
      putTts([
        { ...openaiPrimary, provider: "manual", voice: "uploaded", model: "uploaded" },
        { ...openaiPrimary, textId: "pg001_tx002", fileName: "pg001_tx002.mp3" },
        secondary,
      ])
      const storage = createBookStorage(label, tmpDir)
      try {
        putReadyCoreTts(storage, "pg001_tx001", "pg001_tx002")
      } finally {
        storage.close()
      }

      const body = await (await requestManifest()).json()

      expect(body.voices.primary.label).toBe("alloy")
    })

    it("404s when the language has no secondary narrator", async () => {
      putTts([primary])

      expect((await requestManifest()).status).toBe(404)
    })
  })

  it("includes quiz pages anchored to pages without rendered sections in pages.json", async () => {
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putExtractedPage({
        pageId: `${label}_p2`,
        pageNumber: 2,
        text: "Page two",
        pageImage: {
          imageId: `${label}_p2_page`,
          buffer: Buffer.from("fake-png-data-2"),
          format: "png",
          hash: "hash-2",
          width: 100,
          height: 100,
        },
        images: [],
      })
      storage.putNodeData("quiz-generation", "book", {
        generatedAt: "2026-01-01T00:00:00.000Z",
        language: "en",
        pagesPerQuiz: 3,
        quizzes: [
          {
            quizIndex: 0,
            afterPageId: `${label}_p2`,
            pageIds: [`${label}_p2`],
            question: "What is 2+2?",
            options: [
              { text: "3", explanation: "Nope" },
              { text: "4", explanation: "Yes" },
            ],
            answerIndex: 1,
            reasoning: "test",
          },
        ],
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const res = await app.request(`/books/${label}/adt-preview/content/pages.json`)

    expect(res.status).toBe(200)
    const pages = await res.json() as Array<{ section_id: string; href: string }>
    expect(pages.at(-1)).toEqual({ section_id: "qz001", href: "qz001.html" })
  })

	  it("serves runtime timecodes and enables highlight when word timestamps exist", async () => {
    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      "speech:\n  word_highlighting: true\n",
    )
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("tts", "en", {
        entries: [
          {
            textId: "pg001_t001",
            language: "en",
            fileName: "pg001_t001.mp3",
            voice: "alloy",
            model: "gpt-4o-mini-tts",
            cached: false,
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      storage.putNodeData("tts-timestamps", "en", {
        entries: {
          pg001_t001: {
            textId: "pg001_t001",
            language: "en",
            duration: 0.9,
            words: [
              { word: "Hello", start: 0, end: 0.45 },
              { word: "world", start: 0.45, end: 0.9 },
            ],
          },
        },
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      putReadyCoreTts(storage, "pg001_t001")
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))

    const timecodeRes = await app.request(
      `/books/${label}/adt-preview/content/i18n/en/timecode/timecode_output.json`,
    )
    expect(timecodeRes.status).toBe(200)
    expect(await timecodeRes.json()).toEqual({
      pg001_t001: {
        timecodes: [
          null,
          {
            word_timestamps: [
              { text: "Hello", start: 0, end: 0.45 },
              { text: "world", start: 0.45, end: 0.9 },
            ],
          },
        ],
      },
    })

    const configRes = await app.request(`/books/${label}/adt-preview/assets/config.json`)
    expect(configRes.status).toBe(200)
    const config = await configRes.json() as { bundleVersion: string; features: { highlight: boolean } }
    expect(config.features.highlight).toBe(true)
    expect(config.bundleVersion).not.toBe("1")
	  })

  // #1198: the preview reports its settings back to Studio, and the export
  // lets them override the book's. Starting from the book's own defaults keeps
  // them, instead of the reader's built-in values. Locks stay out of the
  // preview, so the author can still change every setting there; the export
  // writes them.
  it("starts the preview from the book's reader defaults, without its locks", async () => {
    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      "default_settings:\n  dock_layout:\n    position: bottom\n  theme: dark\n  icon_size: md\nlocked_settings:\n  - theme\n",
    )
    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const config = await (await app.request(`/books/${label}/adt-preview/assets/config.json`)).json() as {
      defaultSettings?: unknown
      lockedSettings?: unknown
    }
    expect(config.defaultSettings).toEqual({ dockLayout: { position: "bottom" }, theme: "dark", iconSize: "md" })
    expect(config.lockedSettings).toBeUndefined()
  })

	  it("excludes muted entries from preview audio and timecode maps", async () => {
	    fs.writeFileSync(
	      path.join(tmpDir, label, "config.yaml"),
	      "speech:\n  word_highlighting: true\n  excluded_text_ids:\n    - pg001_t002\n",
	    )
	    const storage = createBookStorage(label, tmpDir)
	    try {
	      storage.putNodeData("tts", "en", {
	        entries: [
	          {
	            textId: "pg001_t001",
	            language: "en",
	            fileName: "pg001_t001.mp3",
	            voice: "alloy",
	            model: "gpt-4o-mini-tts",
	            cached: false,
	          },
	          {
	            textId: "pg001_t002",
	            language: "en",
	            fileName: "pg001_t002.mp3",
	            voice: "alloy",
	            model: "gpt-4o-mini-tts",
	            cached: false,
	          },
	        ],
	        generatedAt: "2026-01-01T00:00:00.000Z",
	      })
	      putReadyCoreTts(storage, "pg001_t001", "pg001_t002")
	      storage.putNodeData("core-tts-catalog", "en", {
	        language: "en",
	        generatedAt: "2026-01-01T00:00:00.000Z",
	        entries: ["pg001_t001", "pg001_t002"].map((id) => ({
	          id,
	          displayText: id,
	          speechText: id,
	          changed: false,
	          transformations: [],
	          status: "ready",
	          generation: {
	            mode: "unchanged",
	            generatedAt: "2026-01-01T00:00:00.000Z",
	            enabledTransformations: [],
	            sourceTextHash: "source",
	            contextHash: "context",
	          },
	        })),
	      })
	      storage.putNodeData("tts-timestamps", "en", {
	        entries: {
	          pg001_t001: {
	            textId: "pg001_t001",
	            language: "en",
	            duration: 0.4,
	            words: [{ word: "Hello", start: 0, end: 0.4 }],
	          },
	          pg001_t002: {
	            textId: "pg001_t002",
	            language: "en",
	            duration: 0.4,
	            words: [{ word: "Muted", start: 0, end: 0.4 }],
	          },
	        },
	        generatedAt: "2026-01-01T00:00:00.000Z",
	      })
	    } finally {
	      storage.close()
	    }

	    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))

	    const audioRes = await app.request(`/books/${label}/adt-preview/content/i18n/en/audios.json`)
	    expect(audioRes.status).toBe(200)
	    expect(await audioRes.json()).toEqual({
	      pg001_t001: "pg001_t001.mp3",
	    })

	    const timecodeRes = await app.request(
	      `/books/${label}/adt-preview/content/i18n/en/timecode/timecode_output.json`,
	    )
	    expect(timecodeRes.status).toBe(200)
	    expect(await timecodeRes.json()).toEqual({
	      pg001_t001: {
	        timecodes: [
	          null,
	          {
	            word_timestamps: [{ text: "Hello", start: 0, end: 0.4 }],
	          },
	        ],
	      },
	    })
	  })

	  it("enables highlight fallback when TTS exists without stored word timestamps", async () => {
    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      "speech:\n  word_highlighting: true\n",
    )
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("tts", "en", {
        entries: [
          {
            textId: "pg001_t001",
            language: "en",
            fileName: "pg001_t001.mp3",
            voice: "alloy",
            model: "gpt-4o-mini-tts",
            cached: false,
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      putReadyCoreTts(storage, "pg001_t001")
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))

    const timecodeRes = await app.request(
      `/books/${label}/adt-preview/content/i18n/en/timecode/timecode_output.json`,
    )
    expect(timecodeRes.status).toBe(200)
    expect(await timecodeRes.json()).toEqual({})

    const configRes = await app.request(`/books/${label}/adt-preview/assets/config.json`)
    expect(configRes.status).toBe(200)
    const config = await configRes.json() as { features: { readAloud: boolean; highlight: boolean } }
    expect(config.features.readAloud).toBe(true)
    expect(config.features.highlight).toBe(true)
  })

  it("disables word-level highlight when speech.word_highlighting is false", async () => {
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("tts", "en", {
        entries: [
          {
            textId: "pg001_t001",
            language: "en",
            fileName: "pg001_t001.mp3",
            voice: "alloy",
            model: "gpt-4o-mini-tts",
            cached: false,
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      storage.putNodeData("tts-timestamps", "en", {
        entries: {
          pg001_t001: {
            textId: "pg001_t001",
            language: "en",
            duration: 0.9,
            words: [
              { word: "Hello", start: 0, end: 0.45 },
              { word: "world", start: 0.45, end: 0.9 },
            ],
          },
        },
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      putReadyCoreTts(storage, "pg001_t001")
    } finally {
      storage.close()
    }

    fs.writeFileSync(
      path.join(tmpDir, label, "config.yaml"),
      "speech:\n  word_highlighting: false\n",
    )

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))

    const configRes = await app.request(`/books/${label}/adt-preview/assets/config.json`)
    expect(configRes.status).toBe(200)
    const config = await configRes.json() as { features: { readAloud: boolean; highlight: boolean } }
    expect(config.features.readAloud).toBe(true)
    expect(config.features.highlight).toBe(false)

    const timecodeRes = await app.request(
      `/books/${label}/adt-preview/content/i18n/en/timecode/timecode_output.json`,
    )
    expect(timecodeRes.status).toBe(200)
    expect(await timecodeRes.json()).toEqual({})
  })

  it("cache-busts embedded preview assets with the latest bundle source version", async () => {
    // bundleVersion derives from the highest mtime in apps/adt-runtime/src/**
    // (plus mtimes of any pre-built bundles in webAssetsDir). Lay out a fake
    // monorepo root so we can control the source-tree mtime.
    const monorepoTmp = fs.mkdtempSync(path.join(os.tmpdir(), "adt-preview-version-"))
    const fakeWebAssets = path.join(monorepoTmp, "assets", "adt")
    const runtimeSrc = path.join(monorepoTmp, "apps", "adt-runtime", "src")
    fs.mkdirSync(fakeWebAssets, { recursive: true })
    fs.mkdirSync(runtimeSrc, { recursive: true })
    // Seed the storage in a fresh tmpDir to keep the preview route happy
    const monorepoBooks = path.join(monorepoTmp, "books")
    fs.mkdirSync(monorepoBooks, { recursive: true })
    // Re-seed minimal book data in the new books dir
    const storage = createBookStorage(label, monorepoBooks)
    try {
      storage.putExtractedPage({
        pageId: `${label}_p1`,
        pageNumber: 1,
        text: "Page one",
        pageImage: {
          imageId: `${label}_p1_page`,
          buffer: Buffer.from("fake-png-data"),
          format: "png",
          hash: "hash-1",
          width: 100,
          height: 100,
        },
        images: [],
      })
      storage.putNodeData("metadata", "book", {
        title: "Preview Book",
        language_code: "en",
        reasoning: "test",
      })
      storage.putNodeData("config", "book", { language: "en" })
      storage.putNodeData("page-sectioning", `${label}_p1`, {
        reasoning: "ok",
        sections: [
          {
            sectionId: `${label}_p1_sec001`,
            sectionType: "content",
            backgroundColor: "#fff",
            textColor: "#000",
            pageNumber: 1,
            isPruned: false,
            nodes: [],
          },
        ],
      })
      storage.putNodeData("web-rendering", `${label}_p1`, {
        sections: [
          {
            sectionIndex: 0,
            sectionType: "content",
            reasoning: "ok",
            html: `<section data-section-id="${label}_p1_sec001"><p>First section body</p></section>`,
          },
        ],
      })
    } finally {
      storage.close()
    }

    const sourceFile = path.join(runtimeSrc, "boot.tsx")
    fs.writeFileSync(sourceFile, "// preview source\n")
    const expectedVersion = new Date("2030-01-01T00:00:00.000Z")
    fs.utimesSync(sourceFile, expectedVersion, expectedVersion)

    try {
      const app = createAdtPreviewRoutes(monorepoBooks, fakeWebAssets, path.resolve(process.cwd(), "config.yaml"))

      const configRes = await app.request(`/books/${label}/adt-preview/assets/config.json`)
      expect(configRes.status).toBe(200)
      const config = await configRes.json() as { bundleVersion: string }

      const htmlRes = await app.request(`/books/${label}/adt-preview/${label}_p1_sec001.html?embed=1`)
      expect(htmlRes.status).toBe(200)
      const html = await htmlRes.text()

      expect(config.bundleVersion).toMatch(new RegExp(`^${Math.trunc(expectedVersion.getTime())}-[a-f0-9]{12}$`))
      expect(html).toContain(`./assets/base.bundle.min.js?v=${config.bundleVersion}`)

      const beforeEasyReadVersion = config.bundleVersion
      const updatedStorage = createBookStorage(label, monorepoBooks)
      try {
        updatedStorage.putNodeData("easy-read", "book", {
          generatedAt: "2030-01-01T00:00:00.000Z",
          blocks: [],
        })
      } finally {
        updatedStorage.close()
      }

      const updatedConfigRes = await app.request(`/books/${label}/adt-preview/assets/config.json`)
      expect(updatedConfigRes.status).toBe(200)
      const updatedConfig = await updatedConfigRes.json() as { bundleVersion: string }
      expect(updatedConfig.bundleVersion).toMatch(new RegExp(`^${Math.trunc(expectedVersion.getTime())}-[a-f0-9]{12}$`))
      expect(updatedConfig.bundleVersion).not.toBe(beforeEasyReadVersion)
    } finally {
      fs.rmSync(monorepoTmp, { recursive: true, force: true })
    }
  })

  it("uses metadata language for preview i18n when no config language is stored", async () => {
    fs.writeFileSync(path.join(tmpDir, label, "config.yaml"), "easy_read:\n  enabled: true\n")
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.clearNodesByType(["config"])
      storage.putNodeData("metadata", "book", {
        title: "Preview Book",
        language_code: "es",
        reasoning: "test",
      })
      storage.putNodeData("web-rendering", `${label}_p1`, {
        sections: [
          {
            sectionIndex: 0,
            sectionType: "content",
            reasoning: "ok",
            html: `<section data-section-id="${label}_p1_sec001"><p data-id="pg001_tx001">Texto original.</p></section>`,
          },
        ],
      })
      storage.putNodeData("easy-read", "book", {
        generatedAt: "2026-01-01T00:00:00.000Z",
        blocks: [
          {
            pageId: `${label}_p1`,
            pageNumber: 1,
            sectionId: `${label}_p1_sec001`,
            sectionIndex: 0,
            sectionType: "content",
            entries: [
              {
                sourceId: "pg001_tx001",
                easyReadId: "pg001_tx001_easy_read",
                originalText: "Texto original.",
                text: "Texto facil.",
                pageId: `${label}_p1`,
                sectionId: `${label}_p1_sec001`,
                sectionIndex: 0,
              },
            ],
          },
        ],
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))

    const configRes = await app.request(`/books/${label}/adt-preview/assets/config.json`)
    expect(configRes.status).toBe(200)
    expect(configRes.headers.get("Cache-Control")).toBe("no-store, max-age=0")
    const config = await configRes.json() as { languages: { available: string[]; default: string } }
    expect(config.languages).toEqual({ available: ["es"], default: "es" })

    const textsRes = await app.request(`/books/${label}/adt-preview/content/i18n/es/texts.json`)
    expect(textsRes.status).toBe(200)
    expect(textsRes.headers.get("Cache-Control")).toBe("no-store, max-age=0")
    const texts = await textsRes.json() as Record<string, string>
    expect(texts.pg001_tx001).toBe("Texto original.")
    expect(texts.pg001_tx001_easy_read).toBe("Texto facil.")
  })

  it("orders pages.json sections by sectionIndex when rendering rows are out of order", async () => {
    const storage = createBookStorage(label, tmpDir)
    try {
      storage.putNodeData("web-rendering", `${label}_p1`, {
        sections: [
          {
            sectionIndex: 1,
            sectionType: "content",
            reasoning: "ok",
            html: `<section role="article" data-section-id="${label}_p1_sec002"><img data-id="hero-image" src="/api/books/${label}/images/hero-image"><img data-id="hero-image-duplicate" src="/api/books/${label}/images/hero-image-duplicate"><p>Second section body</p></section>`,
          },
          {
            sectionIndex: 0,
            sectionType: "content",
            reasoning: "ok",
            html: `<section data-section-id="${label}_p1_sec001"><p>First section body</p></section>`,
          },
        ],
      })
    } finally {
      storage.close()
    }

    const app = createAdtPreviewRoutes(tmpDir, webAssetsDir, path.resolve(process.cwd(), "config.yaml"))
    const res = await app.request(`/books/${label}/adt-preview/content/pages.json`)

    expect(res.status).toBe(200)
    const pages = await res.json() as Array<{ section_id: string; href: string }>
    expect(pages[0]).toEqual({ section_id: `${label}_p1_sec001`, href: `${label}_p1_sec001.html`, page_number: 1 })
    expect(pages[1]).toEqual({ section_id: `${label}_p1_sec002`, href: `${label}_p1_sec002.html`, page_number: 1 })
  })
})
