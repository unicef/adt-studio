import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { runInNewContext } from "node:vm"
import { JSDOM } from "jsdom"
import { randomUUID } from "node:crypto"
import { createBookStorage, type Storage, type PageData } from "@adt/storage"
import { AcceptedLLMCacheEntry, AdtRoundTripManifest, StoryboardGenerationEvidence, StoryboardSourceState, WebRenderingOutput } from "@adt/types"
import { ACCEPTED_LLM_CACHE_NODE, STORYBOARD_GENERATION_EVIDENCE_NODE } from "../storyboard-generation-state.js"
import { storyboardOutputSignature } from "../storyboard-generation.js"
import { captureStoryboardSource, publishStoryboardSource } from "../storyboard-source-state.js"
import {
  computePackagingInputHash,
  buildImageMap,
  buildGlossaryJson,
  injectWebpubStyles,
  packageAdtWeb,
  pageNeedsActivitiesBundle,
  renderPageHtml,
  resolveReflowableFontChain,
  renderQuizHtml,
  rewriteImageUrls,
  convertLatexToMathml,
  convertLatexString,
  containsMathContent,
} from "../packaging/web.js"
import { packageWebpub, nestTocEntries, injectActivitiesBundle } from "../packaging/webpub.js"
import { packageFilesAvailable } from "../packaging/bundle-files.js"
import { resolveReadingOrder } from "../reading-order.js"
import { adtTextFingerprint } from "../adt-round-trip/manifest.js"

/**
 * Read the bundle's first reading-order page. Goes through pages.json rather
 * than a hardcoded filename so these tests assert on content, not on naming.
 */
function readFirstPage(dir: string): string {
  const pages = JSON.parse(
    fs.readFileSync(path.join(dir, "content", "pages.json"), "utf-8"),
  ) as Array<{ href: string }>
  return fs.readFileSync(path.join(dir, pages[0].href), "utf-8")
}
import { deriveQuizPalette } from "../quiz-palette.js"

function createMockStorage(
  pages: PageData[],
  nodeData: Record<string, Record<string, unknown>>,
): Storage {
  // These fixtures are paired source/render publications, not identityless legacy imports.
  for (const [pageId, value] of Object.entries(nodeData["web-rendering"] ?? {})) {
    const rendering = value as { sections: Array<{ sectionIndex: number; sectionId?: string }> }
    const source = (nodeData["fixed-layout-sectioning"]?.[pageId] ?? nodeData["page-sectioning"]?.[pageId]) as { sections: Array<{ sectionId: string }> } | undefined
    for (const entry of rendering.sections) {
      const owner = source?.sections[entry.sectionIndex]?.sectionId
      if (owner) entry.sectionId = owner
    }
  }
  return {
    getLatestNodeData(node: string, itemId: string) {
      const data = nodeData[node]?.[itemId]
      return data !== undefined ? { version: 1, data } : null
    },
    getPages: () => pages,
    getPageImageBase64: () => "",
    getImageBase64: () => "",
    getPageImages: () => [],
    getImageMeta: () => null,
    putNodeData: () => 1,
    clearExtractedData: () => {},
    putExtractedPage: () => {},
    appendLlmLog: () => {},
    getSignLanguageVideos: () => [],
    getSignLanguageVideoPath: () => null,
    getNodeItemIds: (node) => Object.keys(nodeData[node] ?? {}),
    getNodeVersionFingerprint: (excludeNodes: string[] = []) =>
      Object.entries(nodeData)
        .filter(([node]) => !excludeNodes.includes(node))
        .flatMap(([node, items]) =>
          Object.keys(items).map((itemId) => ({ node, itemId, version: 1 })),
        )
        .sort((a, b) => a.node.localeCompare(b.node) || a.itemId.localeCompare(b.itemId)),
    close: () => {},
  }
}

function readyCoreTtsCatalog(...ids: string[]) {
  return {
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
  }
}

function createWebAssets(webAssetsDir: string): void {
  fs.mkdirSync(webAssetsDir, { recursive: true })
  fs.mkdirSync(path.join(webAssetsDir, "libs/fontawesome/css"), { recursive: true })
  fs.writeFileSync(path.join(webAssetsDir, "libs/fontawesome/css/all.min.css"), ".icon { display: inline; }")
  // Pre-built runtime bundles. In production these come from
  // apps/adt-runtime/build.config.mjs; in tests we write them directly so
  // buildJsBundle's "copy from webAssetsDir" path is exercised without
  // pulling in the real React build.
  const bundleStub = 'window.__ADT_BUNDLE_TEST__ = "ok";\n'
  fs.writeFileSync(path.join(webAssetsDir, "base.bundle.min.js"), bundleStub)
  fs.writeFileSync(path.join(webAssetsDir, "base.bundle.local.js"), bundleStub)
  fs.writeFileSync(
    path.join(webAssetsDir, "base.bundle.min.js.map"),
    '{"version":3,"sources":["base.tsx"],"mappings":""}',
  )
  fs.writeFileSync(path.join(webAssetsDir, "fonts.css"), "body { font-family: serif; }")
  fs.writeFileSync(
    path.join(webAssetsDir, "tailwind_css.css"),
    "@tailwind base;\n@tailwind components;\n@tailwind utilities;\n",
  )
}

function createMinimalStorage(): Storage {
  return createMockStorage(
    [{ pageId: "pg001", pageNumber: 1, text: "Page one" }],
    {
      "web-rendering": {
        pg001: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "ok", html: "<div>Hello</div>" },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    },
  )
}

describe("renderPageHtml", () => {
  it("publishes section-owned text answer keys without translating structural answers or rewriting inputs", () => {
    const answers = { answer1: "sun", activity_gen_legacy: "moon", open: "", numeric: 100, choice: true }
    const window: Record<string, unknown> = {}
    for (const sectionId of ["pg012_s2", "pg012_sec003"]) {
      const html = renderPageHtml({
        content: '<section><input data-activity-item="answer1"></section>',
        language: "en", sectionId, pageTitle: "Legacy", pageIndex: 1,
        hasMath: false, bundleVersion: "1", activityAnswers: answers,
      })
      const dom = new JSDOM(html)
      for (const script of dom.window.document.querySelectorAll("script")) {
        if (script.textContent?.includes("window.activityAnswerTextIds")) runInNewContext(script.textContent, { window })
      }
      expect(window.activityAnswerTextIds).toEqual({
        answer1: `${sectionId}_ans_answer1`,
        activity_gen_legacy: `${sectionId}_ans_${sectionId}__activity_gen_legacy`,
      })
      expect(dom.window.document.querySelector("input")?.getAttribute("type")).toBeNull()
      dom.window.close()
    }
    const plain = new JSDOM(renderPageHtml({
      content: "<p>Following page</p>", language: "en", sectionId: "next",
      pageTitle: "Legacy", pageIndex: 2, hasMath: false, bundleVersion: "1",
    }))
    for (const script of plain.window.document.querySelectorAll("script")) {
      if (script.textContent?.includes("window.activityAnswerTextIds")) runInNewContext(script.textContent, { window })
    }
    expect(window.activityAnswerTextIds).toEqual({})
    plain.window.close()
  })

  it("marks a right-to-left book on the root element and leaves other books untouched", () => {
    const rootTag = (language: string) =>
      renderPageHtml({
        content: "<p>متن</p>", language, sectionId: "pg001",
        pageTitle: "Test", pageIndex: 1, hasMath: false, bundleVersion: "1",
      }).match(/<html[^>]*>/)?.[0]

    expect(rootTag("ur")).toBe('<html lang="ur" dir="rtl">')
    expect(rootTag("ur-PK")).toBe('<html lang="ur-PK" dir="rtl">')
    expect(rootTag("ar")).toBe('<html lang="ar" dir="rtl">')
    // Left-to-right pages are emitted exactly as before.
    expect(rootTag("en")).toBe('<html lang="en">')
    expect(rootTag("hi")).toBe('<html lang="hi">')
  })

  describe("direction-neutral pages (SPEC-0024)", () => {
    const page = (language: string, outputLanguages: string[] | undefined, content: string) =>
      renderPageHtml({
        content, language, outputLanguages, sectionId: "pg001",
        pageTitle: "Test", pageIndex: 1, hasMath: false, bundleVersion: "1",
      })
    const english = '<section><p class="text-left" data-id="t1">Hello</p><p class="text-right" data-id="t2">Signed</p></section>'

    it("AC-8: leaves a book with no right-to-left language exactly as it was", () => {
      const single = page("en", ["en"], english)
      expect(single).toContain('class="text-left"')
      expect(single).toContain('class="text-right"')
      expect(page("en", ["en", "fr"], english)).toBe(single)
      expect(page("en", undefined, english)).toBe(single)
    })

    it("AC-8: converts alignment when a left-to-right book has a right-to-left translation", () => {
      const html = page("en", ["en", "ur"], english)
      expect(html).toContain('class="text-start" data-id="t1"')
      expect(html).toContain('class="text-end" data-id="t2"')
      expect(html).not.toMatch(/text-(left|right)/)
      // The page itself is still rendered left to right.
      expect(html).toContain('<html lang="en">')
    })

    it("AC-8: converts a right-to-left book's pages and drops their redundant dir", () => {
      const html = page("ur", ["ur", "en"], '<section dir="rtl"><p class="text-right" data-id="t1">متن</p></section>')
      expect(html).toContain('<html lang="ur" dir="rtl">')
      expect(html).toContain('class="text-start" data-id="t1"')
      expect(html).not.toMatch(/<section[^>]*\bdir=/)
    })
  })

  it("does not emit font preload links (fonts are declared in fonts.css)", () => {
    const html = renderPageHtml({
      content: "<p>Hello</p>",
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect((html.match(/<main\b/g) ?? [])).toHaveLength(1)
    expect(html).toContain('<main class="w-full">')
    expect(html).toContain('<div id="content" class="mx-auto opacity-0">')
    expect(html).not.toContain('rel="preload"')
    expect(html).not.toContain("Merriweather-VariableFont.woff2")
    expect(html).toContain('href="./assets/fonts.css"')
  })

  it("centres a reused #content wrapper — `container` only caps the width", () => {
    const html = renderPageHtml({
      content: '<div id="content" class="container"><p>Hello</p></div>',
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect((html.match(/id="content"/g) ?? [])).toHaveLength(1)
    expect(html).toContain('<div id="content" class="container mx-auto opacity-0">')
  })

  it("keeps the reused wrapper centred in embed mode, where opacity is skipped", () => {
    const html = renderPageHtml({
      content: '<div id="content" class="container"><p>Hello</p></div>',
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
      embed: true,
    })

    expect(html).toContain('<div id="content" class="container mx-auto">')
    expect(html).not.toContain("opacity-0")
  })

  it("does not duplicate classes the wrapper already carries", () => {
    const html = renderPageHtml({
      content: '<div id="content" class="container mx-auto opacity-0"><p>Hello</p></div>',
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect(html).toContain('<div id="content" class="container mx-auto opacity-0">')
  })

  it("strips contenteditable left over from the storyboard editor", () => {
    const html = renderPageHtml({
      content: `<p data-id="x" contenteditable="true" style="font-family:Arial">Edited</p>`,
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect(html).not.toMatch(/contenteditable/i)
    expect(html).toContain('style="font-family:Arial"')
  })

  it("injects a Google Fonts stylesheet for fonts the page actually uses", () => {
    const html = renderPageHtml({
      content: `<p><span style="font-family:'Mouse Memoirs',Merriweather,serif">Hi</span></p>`,
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect(html).toContain("fonts.googleapis.com/css2?family=Mouse+Memoirs")
    expect(html).toContain('rel="preconnect"')
  })

  it("injects a reflowable base-font override and loads it from Google", () => {
    const html = renderPageHtml({
      content: "<p>Hello</p>",
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
      bodyFontFamily: "'Atkinson Hyperlegible','Merriweather',sans-serif",
    })

    // Base-font override style is present and targets body + block elements.
    expect(html).toContain("'Atkinson Hyperlegible','Merriweather',sans-serif")
    expect(html).toMatch(/<style>[\s\S]*body, p, h1[\s\S]*font-family:/)
    // The body family is also loaded from Google Fonts.
    expect(html).toContain("fonts.googleapis.com/css2?family=Atkinson+Hyperlegible")
  })

  it("does not load an unregistered body family from Google Fonts", () => {
    const html = renderPageHtml({
      content: "<p>Hello</p>",
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
      bodyFontFamily: "'Aguafina Script','Merriweather',sans-serif",
    })

    expect(html).toContain("'Aguafina Script','Merriweather',sans-serif")
    expect(html).not.toContain("fonts.googleapis.com/css2?family=Aguafina+Script")
  })

  it("omits the base-font override when bodyFontFamily is unset", () => {
    const html = renderPageHtml({
      content: "<p>Hello</p>",
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })
    expect(html).not.toContain("Atkinson Hyperlegible")
  })

  it("does not inject Google Fonts links when no registered font is used", () => {
    const html = renderPageHtml({
      content: `<p><span style="font-family:Palatino,Merriweather,serif">Hi</span></p>`,
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect(html).not.toContain("fonts.googleapis.com")
  })

  it("uses offline/SCORM scripts instead of type=module in normal mode", () => {
    const html = renderPageHtml({
      content: "<p>Hello</p>",
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect(html).toContain('src="./assets/offline-preloader.js"')
    expect(html).toContain('src="./assets/scorm.js"')
    expect(html).toContain('src="./assets/base.bundle.local.js"')
    expect(html).not.toContain('type="module"')
  })

  it("keeps type=module script in embed mode", () => {
    const html = renderPageHtml({
      content: "<p>Hello</p>",
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
      embed: true,
    })

    expect(html).toContain('type="module"')
    expect(html).toContain("base.bundle.min.js")
    expect(html).not.toContain("offline-preloader.js")
    expect(html).not.toContain("scorm.js")
  })

  it("injects the custom-activity registration stub in <head> for activity_custom pages", () => {
    const html = renderPageHtml({
      content:
        '<section data-section-type="activity_custom_jigsaw" data-id="pg008_s2"><div>tiles</div><script>window.adtRegisterCustomActivity(section,{validate:()=>true});</script></section>',
      language: "en",
      sectionId: "pg008",
      pageTitle: "Test",
      pageIndex: 8,
      hasMath: false,
      bundleVersion: "1",
    })

    // The stub defines the registration hook and a pending queue...
    expect(html).toContain("window.adtRegisterCustomActivity=function")
    expect(html).toContain("__adtPendingCustomActivities")
    // ...and it MUST live in <head>, before the section's parse-time script runs.
    const headEnd = html.indexOf("</head>")
    const stubAt = html.indexOf("__adtPendingCustomActivities")
    const sectionAt = html.indexOf("activity_custom_jigsaw")
    expect(stubAt).toBeGreaterThan(0)
    expect(stubAt).toBeLessThan(headEnd)
    expect(stubAt).toBeLessThan(sectionAt)
  })

  it("does not inject the custom-activity stub for non-custom pages", () => {
    const html = renderPageHtml({
      content: '<section data-section-type="activity_multiple_choice"><p>Pick one</p></section>',
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect(html).not.toContain("__adtPendingCustomActivities")
  })

  it("does not reference woff2 fonts directly (they are declared in fonts.css)", () => {
    const html = renderPageHtml({
      content: "<p>Hello</p>",
      language: "en",
      sectionId: "pg001",
      pageTitle: "Test",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect(html).not.toContain("woff2")
  })

  it("injects an sr-only h1 fallback when content has no headings", () => {
    const html = renderPageHtml({
      content: "<p>Hello</p>",
      language: "en",
      sectionId: "pg001",
      pageTitle: "Book Title",
      pageHeading: "Lesson heading",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect(html).toContain('<h1 class="sr-only" id="page-heading">Lesson heading</h1>')
  })


  it("promotes the first content heading to h1 before using the shell fallback", () => {
    const html = renderPageHtml({
      content: '<div id="content"><section><h2 data-id="tx001">Lesson heading</h2><p>Hello</p></section></div>',
      language: "en",
      sectionId: "pg001",
      pageTitle: "Book Title",
      pageHeading: "Lesson heading",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect(html).toContain('<h1 data-id="tx001">Lesson heading</h1>')
    expect(html).not.toContain('id="page-heading"')
    expect(html).not.toContain('<h2 data-id="tx001">Lesson heading</h2>')
  })

  it("does not inject a fallback h1 when content already has one", () => {
    const html = renderPageHtml({
      content: '<div id="content"><section><h1>Visible heading</h1><p>Hello</p></section></div>',
      language: "en",
      sectionId: "pg001",
      pageTitle: "Book Title",
      pageHeading: "Lesson heading",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
    })

    expect((html.match(/<h1\b/g) ?? [])).toHaveLength(1)
    expect(html).not.toContain('id="page-heading"')
  })

  it("injects the sr-only h1 fallback on fixed-layout pages too", () => {
    const html = renderPageHtml({
      content:
        '<div id="content" data-section-type="fixed-layout-page" style="position:relative;width:800px;height:600px"><img src="images/pg001_im001.png" alt=""><p data-id="pg001_t1" style="position:absolute;left:10px;top:10px">Hello</p></div>',
      language: "en",
      sectionId: "pg001",
      pageTitle: "Book Title",
      pageHeading: "Lesson heading",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
      fixedViewport: { width: 800, height: 600 },
    })

    expect((html.match(/<h1\b/g) ?? [])).toHaveLength(1)
    expect(html).toContain('<h1 class="sr-only" id="page-heading">Lesson heading</h1>')
    // The fixed-layout shell is otherwise unchanged: bare <main>, fixed viewport
    // meta, and the heading sits inside <main> ahead of #content.
    expect(html).toContain("<main>")
    expect(html).not.toContain('<main class="w-full">')
    expect(html).toContain('content="width=800, height=600"')
    const mainAt = html.indexOf("<main>")
    const headingAt = html.indexOf('id="page-heading"')
    const contentAt = html.indexOf('id="content"')
    expect(headingAt).toBeGreaterThan(mainAt)
    expect(headingAt).toBeLessThan(contentAt)
  })

  it("does not duplicate the h1 on a fixed-layout page that already has one", () => {
    const html = renderPageHtml({
      content:
        '<div id="content" data-section-type="fixed-layout-page" style="position:relative;width:800px;height:600px"><h1 data-id="pg001_t1" style="position:absolute;left:10px;top:10px">Visible heading</h1></div>',
      language: "en",
      sectionId: "pg001",
      pageTitle: "Book Title",
      pageHeading: "Lesson heading",
      pageIndex: 1,
      hasMath: false,
      bundleVersion: "1",
      fixedViewport: { width: 800, height: 600 },
    })

    expect((html.match(/<h1\b/g) ?? [])).toHaveLength(1)
    expect(html).toContain("<h1 data-id=\"pg001_t1\"")
    expect(html).not.toContain('id="page-heading"')
  })
})

describe("resolveReflowableFontChain", () => {
  const fakeStorage = (category: string | null, registry?: unknown) =>
    ({
      getLatestNodeData: (node: string) =>
        node === "font-profile"
          ? { data: { category }, version: 1 }
          : node === "font-registry" && registry
            ? { data: registry, version: 1 }
            : null,
    }) as unknown as Storage

  const bodyFontRegistry = {
    fonts: [
      {
        id: "aguafina-script",
        family: "Aguafina Script",
        source: "google",
        faces: [],
        role: "body",
        roleLockedByUser: true,
      },
    ],
  }

  it("returns undefined for fixed-layout books (keep original fonts)", () => {
    expect(resolveReflowableFontChain(fakeStorage("sans"), { fixedLayout: true })).toBeUndefined()
  })

  it("returns undefined when the resolved font is the Merriweather default", () => {
    expect(resolveReflowableFontChain(fakeStorage("serif"), {})).toBeUndefined()
    expect(resolveReflowableFontChain(fakeStorage(null), {})).toBeUndefined()
  })

  it("returns the chain for a sans-serif book", () => {
    expect(resolveReflowableFontChain(fakeStorage("sans"), {})).toBe(
      "'Atkinson Hyperlegible','Merriweather',sans-serif",
    )
  })

  it("honors an explicit override", () => {
    expect(resolveReflowableFontChain(fakeStorage("serif"), { reflowableFont: "lora" })).toBe(
      "Lora,'Merriweather',serif",
    )
  })

  it("prefers an attached font assigned the body role", () => {
    expect(
      resolveReflowableFontChain(fakeStorage("sans", bodyFontRegistry), {
        reflowableFont: "lora",
      }),
    ).toBe("'Aguafina Script','Merriweather',sans-serif")
  })

  it("ignores body-role fonts for fixed-layout books", () => {
    expect(
      resolveReflowableFontChain(fakeStorage("sans", bodyFontRegistry), { fixedLayout: true }),
    ).toBeUndefined()
  })
})

describe("renderQuizHtml", () => {
  it("does not emit the invalid activity role", () => {
    const html = renderQuizHtml(
      {
        quizIndex: 0,
        afterPageId: "pg001",
        pageIds: ["pg001"],
        question: "What is 2+2?",
        options: [
          { text: "3", explanation: "Nope" },
          { text: "4", explanation: "Yes" },
        ],
        answerIndex: 1,
        reasoning: "...",
      },
      "qz001",
      undefined,
    )

    expect(html).toContain('<section')
    expect(html).toContain('data-section-id="qz001"')
    expect(html).not.toContain('role="activity"')
  })

  const sampleQuiz = {
    quizIndex: 0,
    afterPageId: "pg001",
    pageIds: ["pg001"],
    question: "What is 2+2?",
    options: [
      { text: "3", explanation: "Nope" },
      { text: "4", explanation: "Yes" },
    ],
    answerIndex: 1,
    reasoning: "...",
  }

  it("uses the legacy template when no style is given", () => {
    const html = renderQuizHtml(sampleQuiz, "qz001", undefined)
    expect(html).toContain("bg-[#FFFAF5]")
    expect(html).not.toContain("--quiz-accent")
    // Options are a fixed width so they don't resize when feedback appears.
    expect(html).toContain("w-[34rem]")
    expect(html).not.toContain("w-full max-w-xl")
    expect(html).toContain("outline: 3px solid #2563eb")
    expect(html).not.toContain("focus:ring-green-300")
  })

  it("themes the quiz as a callout when a style is given, preserving the interactive contract", () => {
    const palette = deriveQuizPalette([
      { backgroundColor: "#FFFFFF", textColor: "#111111" },
      { backgroundColor: "#FFFFFF", textColor: "#111111" },
      { backgroundColor: "#FFFFFF", textColor: "#111111" },
      { backgroundColor: "#0A8F5A", textColor: "#FFFFFF" }, // green callout section
    ])
    const html = renderQuizHtml(sampleQuiz, "qz001", undefined, { palette })
    // Book typography + callout structure applied.
    expect(html).toContain("adt-body")
    expect(html).toContain("--quiz-accent: #0A8F5A;")
    expect(html).toContain("quiz-header") // colored header band
    expect(html).toContain("quiz-body") // pale card body
    expect(html).not.toContain("bg-[#FFFAF5]")
    // Interactive contract preserved.
    expect(html).toContain('data-correct-answers=')
    expect(html).toContain('data-activity-item="qz001_o0"')
    expect(html).toContain('class="option-text block adt-body"')
    expect(html).toContain("outline: 3px solid #2563eb")
  })
})

describe("packageAdtWeb", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "package-web-"))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it.each([false, true])("bounds caption inventory reads and refreshes shared image owners (fixed=%s)", async (fixedLayout) => {
    const bookDir = path.join(tmpDir, "caption-book")
    const webAssetsDir = path.join(tmpDir, "web-assets")
    fs.mkdirSync(path.join(bookDir, "images"), { recursive: true })
    createWebAssets(webAssetsDir)
    const imageIds = ["shared", "decoration", "fallback"]
    for (const id of imageIds) fs.writeFileSync(path.join(bookDir, "images", `${id}.png`), `image-${id}`)
    const pages = Array.from({ length: 24 }, (_, index) => ({ pageId: `pg${String(index + 1).padStart(3, "0")}`, pageNumber: index + 1, text: "Page" }))
    const sourceNode = fixedLayout ? "fixed-layout-sectioning" : "page-sectioning"
    const nodeData: Record<string, Record<string, unknown>> = { [sourceNode]: {}, "web-rendering": {}, "image-captioning": {
      pg001: { captions: [{ imageId: "shared", caption: "Owner description" }, { imageId: "decoration", caption: "Decorative owner", decorative: true }] },
      pg024: { captions: [{ imageId: "shared", caption: "Obsolete local description" }, { imageId: "fallback", caption: "Local fallback" }] },
    } }
    for (const page of pages) {
      nodeData[sourceNode][page.pageId] = { reasoning: "source", sections: [{ sectionId: `${page.pageId}_sec001`, sectionType: "content", nodes: [], backgroundColor: "#fff", textColor: "#000", pageNumber: page.pageNumber, isPruned: false }] }
      nodeData["web-rendering"][page.pageId] = { sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "rendered", html: imageIds.map(id => `<img data-id="${id}" src="/api/books/caption-book/images/${id}">`).join("") }] }
    }
    const storage = createMockStorage(pages, nodeData)
    storage.getImageMeta = id => imageIds.includes(id) ? { pageId: "pg001", relativePath: `images/${id}.png` } : null
    const reads = vi.spyOn(storage, "getLatestNodeData")
    const options = { bookDir, label: "caption-book", language: "en", outputLanguages: ["en"], title: "Book", webAssetsDir, fixedLayout }
    try {
      await packageAdtWeb(storage, options)
      // Bound full-book storage work, independently of device speed or page HTML.
      expect(reads.mock.calls.filter(([node]) => node === "web-rendering").length).toBeLessThan(pages.length * 16)
      const lastPage = path.join(bookDir, "adt/pg024_sec001.html")
      const first = fs.readFileSync(lastPage, "utf8")
      expect(first).toContain('alt="Owner description"')
      expect(first).not.toContain("Obsolete local description")
      expect(first).toContain('alt="Local fallback"')
      expect(first).toContain('aria-hidden="true"')

      // A new build must read current captions, including an owner outside the
      // mandatory part window. No snapshot can survive into the next build.
      nodeData["image-captioning"].pg001 = { captions: [{ imageId: "shared", caption: "Updated owner" }, { imageId: "decoration", caption: "Now informative", decorative: false }] }
      fs.writeFileSync(path.join(bookDir, "part.json"), JSON.stringify({ adtPart: 1, sourceLabel: "caption-book", title: null, range: { startPage: 24, endPage: 24 }, pageCount: 24, fingerprint: {}, identityHash: "identity", semanticsHash: "semantics", createdAt: "2026-11-13T00:00:00Z", partLabelSuggestion: "part" }))
      reads.mockClear()
      await packageAdtWeb(storage, options)
      expect(reads.mock.calls.filter(([node]) => node === "web-rendering").length).toBeLessThan(pages.length * 16)
      const next = fs.readFileSync(lastPage, "utf8")
      expect(next).toContain('alt="Updated owner"')
      expect(next).toContain('alt="Now informative"')
      expect(next).not.toContain('aria-hidden="true"')
      expect(next).toContain('alt="Local fallback"')
      expect(JSON.parse(fs.readFileSync(path.join(bookDir, "adt/content/pages.json"), "utf8"))).toHaveLength(1)
      for (const id of imageIds) expect(fs.readFileSync(path.join(bookDir, "images", `${id}.png`), "utf8")).toBe(`image-${id}`)
    } finally { reads.mockRestore() }
  })

  it("refuses a package with only unsafe section ids before publishing page files", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)
    const storage = createMockStorage(
      [{ pageId: "pg001", pageNumber: 1, text: "Page" }],
      {
        "web-rendering": {
          pg001: {
            sections: [{ sectionIndex: 0, sectionType: "content", reasoning: "", html: "<p>Page</p>" }],
          },
        },
        "page-sectioning": {
          pg001: {
            reasoning: "",
            sections: [{
              sectionId: "../../other-book/adt/index",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            }],
          },
        },
      },
    )

    await expect(packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book",
      webAssetsDir,
    })).rejects.toMatchObject({ code: "PACKAGE_FILES_INCOMPLETE" })
    expect(fs.existsSync(path.join(tmpDir, "other-book", "adt", "index.html"))).toBe(false)
  })

  it("uses a safe default locale, avoids page-number carryover, and escapes inline answer JSON", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.copyFileSync(
      path.resolve(process.cwd(), "assets", "AGENTS.md.liquid"),
      path.join(tmpDir, "AGENTS.md.liquid"),
    )

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
      { pageId: "pg002", pageNumber: 2, text: "Page two" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: "<div>First page</div>",
              activityAnswers: {
                q1: "</script><script>alert('x')</script>",
              },
            },
          ],
        },
        pg002: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: "<div>Second page</div>",
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 10,
              isPruned: false,
            },
          ],
        },
        pg002: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg002_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: null,
              isPruned: false,
            },
          ],
        },
      },
      "text-catalog-translation": {
        fr: {
          entries: [{ id: "tx001", text: "Bonjour" }],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["fr"],
      title: "Book Title",
      webAssetsDir,
    })

    const pagesJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "pages.json"), "utf-8"),
    ) as Array<{ section_id: string; href: string; page_number?: number }>
    expect(pagesJson).toHaveLength(2)
    expect(pagesJson[0]).toEqual({ section_id: "pg001_sec001", href: "pg001_sec001.html", page_number: 10 })
    expect(pagesJson[1]).toEqual({ section_id: "pg002_sec001", href: "pg002_sec001.html" })

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as { languages: { default: string; available: string[] }; features: { voiceVariants: boolean } }
    expect(configJson.languages.available).toEqual(["fr"])
    // #1157: no second narrator, so the runtime skips the voice files.
    expect(configJson.features.voiceVariants).toBe(false)
    expect(configJson.languages.default).toBe("fr")

    // F4: the deselected source language ships only what re-import needs.
    const sourceLocaleDir = path.join(bookDir, "adt", "content", "i18n", "en")
    expect(fs.readdirSync(sourceLocaleDir).sort()).toEqual(
      expect.arrayContaining(["texts.json"]),
    )
    for (const name of ["audio", "audios.json", "speech_texts.json", "timecode", "video", "videos.json", "images.json", "freshness.json"]) {
      expect(fs.existsSync(path.join(sourceLocaleDir, name))).toBe(false)
    }
    expect(fs.existsSync(path.join(bookDir, "adt", "content", "i18n", "fr", "audios.json"))).toBe(true)

    const pageHtml = readFirstPage(path.join(bookDir, "adt"))
    expect((pageHtml.match(/<main\b/g) ?? [])).toHaveLength(1)
    expect(pageHtml).toContain("window.correctAnswers = JSON.parse(")
    expect(pageHtml).not.toContain("</script><script>alert('x')</script>")
    expect(pageHtml).toContain("\\u003c/script\\u003e\\u003cscript\\u003e")

    const bundlePath = path.join(bookDir, "adt", "assets", "base.bundle.min.js")
    expect(fs.existsSync(bundlePath)).toBe(true)
    expect(fs.readFileSync(bundlePath, "utf-8")).toContain("__ADT_BUNDLE_TEST__")

    // Offline preloader generated
    const preloaderPath = path.join(bookDir, "adt", "assets", "offline-preloader.js")
    expect(fs.existsSync(preloaderPath)).toBe(true)
    const preloader = fs.readFileSync(preloaderPath, "utf-8")
    expect(preloader).toContain("window.fetch")
    expect(preloader).toContain("INLINE")

    // Local bundle generated (no export statement)
    const localBundlePath = path.join(bookDir, "adt", "assets", "base.bundle.local.js")
    expect(fs.existsSync(localBundlePath)).toBe(true)

    // SCORM adapter generated
    const scormPath = path.join(bookDir, "adt", "assets", "scorm.js")
    expect(fs.existsSync(scormPath)).toBe(true)
    expect(fs.readFileSync(scormPath, "utf-8")).toContain("LMSInitialize")

    // SCORM manifest generated
    const manifestPath = path.join(bookDir, "adt", "imsmanifest.xml")
    expect(fs.existsSync(manifestPath)).toBe(true)
    const manifest = fs.readFileSync(manifestPath, "utf-8")
    expect(manifest).toContain("ADL SCORM")
    expect(manifest).toContain("index.html")

    const roundTripManifest = AdtRoundTripManifest.parse(JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "manifest.json"), "utf-8"),
    ))
    expect(roundTripManifest).toMatchObject({
      formatVersion: 1,
      editingContract: { version: 2 },
      book: { label: "book", title: "Book Title" },
      languages: { source: "en", output: ["fr"] },
      baselines: {
        glossary: null,
        tocGeneration: null,
        textCatalogTranslations: { fr: 1 },
      },
      textCatalog: { version: null },
    })
    expect(roundTripManifest.frozen?.sourceTextsFingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(roundTripManifest.frozen?.pageHtmlFingerprints["pg001_sec001.html"]).toMatch(/^[a-f0-9]{64}$/)
    // F12: every shipped image alt is fingerprinted, so an alt edit is visible on import.
    const shippedAlts = new Map<string, string>()
    for (const page of ["pg001_sec001.html", "pg002_sec001.html"]) {
      const html = fs.readFileSync(path.join(bookDir, "adt", page), "utf-8")
      for (const match of html.matchAll(/<img[^>]*?data-id="([^"]+)"[^>]*?alt="([^"]*)"/g)) {
        if (!shippedAlts.has(match[1])) shippedAlts.set(match[1], match[2])
      }
    }
    expect(roundTripManifest.frozen?.imageAltFingerprints).toEqual(Object.fromEntries(
      [...shippedAlts].map(([id, alt]) => [id, adtTextFingerprint(alt)]),
    ))
    // Every shipped text is fingerprinted per locale, matching texts.json.
    for (const language of ["en", "fr"]) {
      const texts = JSON.parse(fs.readFileSync(
        path.join(bookDir, "adt", "content", "i18n", language, "texts.json"),
        "utf-8",
      )) as Record<string, string>
      expect(roundTripManifest.frozen?.textFingerprints?.[language]).toEqual(Object.fromEntries(
        Object.entries(texts).map(([id, text]) => [id, adtTextFingerprint(text)]),
      ))
    }
    const agentsGuide = fs.readFileSync(path.join(bookDir, "adt", "AGENTS.md"), "utf-8")
    expect(agentsGuide).toContain("<!-- adt-studio-agent-guide: 4 -->")
    expect(agentsGuide).toContain("### Repairing a bundle ADT Studio rejected")
    expect(agentsGuide).toContain("editing contract version `2`")
    expect(agentsGuide).toContain("activity_custom_<descriptive_slug>")
    expect(agentsGuide).toContain("editingContract.nonActivities")
    expect(agentsGuide).toContain('data-adt-non-activity="true"')
    expect(agentsGuide).toContain("Adding, removing, or reordering pages")
    expect(agentsGuide).toContain("activity_multiple_choice")
    expect(agentsGuide).toContain("Choose exactly one answer from several options.")
    expect(agentsGuide).toContain("Audit every page for learning activities")
    expect(agentsGuide).toContain("Do not add custom stylesheet files")
    // An assistant once put a heading's data-id in aria-labelledby: the guide
    // must say these references point to id attributes inside the section.
    expect(agentsGuide).toContain("never to a `data-id`")
    expect(agentsGuide).toMatch(/aria-labelledby[^\n]*inside the same activity section/)
    expect(agentsGuide).toMatch(/HTML parser or the DOM[^\n]*not text search/)
    // Repair requests append this guide, and assistants limit how much text can be
    // pasted: keep it short (#1185). 13,500 characters before version 4.
    expect(agentsGuide.length).toBeLessThan(11_000)
    expect(fs.readFileSync(path.join(bookDir, "adt", "CLAUDE.md"), "utf-8")).toBe(agentsGuide)
  })

  it("packages persisted Easy Read entries for the source language", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [{ pageId: "pg001", pageNumber: 1, text: "Page one" }]
    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<p data-id="pg001_tx001">Original text</p>',
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
      "text-catalog": {
        book: {
          entries: [{ id: "pg001_tx001", text: "Original text", pageId: "pg001" }],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      "easy-read": {
        book: {
          generatedAt: "2026-01-02T00:00:00.000Z",
          blocks: [
            {
              pageId: "pg001",
              pageNumber: 1,
              sectionId: "pg001_sec001",
              sectionIndex: 0,
              sectionType: "content",
              entries: [
                {
                  sourceId: "pg001_tx001",
                  easyReadId: "pg001_tx001_easy_read",
                  originalText: "Original text",
                  text: "Easy text",
                  pageId: "pg001",
                  sectionId: "pg001_sec001",
                  sectionIndex: 0,
                },
              ],
            },
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const textsJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "i18n", "en", "texts.json"), "utf-8"),
    ) as Record<string, string>
    expect(textsJson.pg001_tx001).toBe("Original text")
    expect(textsJson.pg001_tx001_easy_read).toBe("Easy text")

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as { features: { easyRead: boolean } }
    expect(configJson.features.easyRead).toBe(true)

    const roundTripManifest = AdtRoundTripManifest.parse(JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "manifest.json"), "utf-8"),
    ))
    expect(roundTripManifest.frozen?.sourceTextsFingerprint).toMatch(/^[a-f0-9]{64}$/)
    expect(roundTripManifest.textCatalog.idFingerprint)
      .not.toBe(roundTripManifest.translatableText.idFingerprint)
  })

  it("AC-2: element-audio catalog ids stay out of texts.json", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const storage = createMockStorage(
      [{ pageId: "pg001", pageNumber: 1, text: "Page one" }],
      {
        "web-rendering": {
          pg001: {
            sections: [
              {
                sectionIndex: 0,
                sectionType: "content",
                reasoning: "ok",
                html: '<p data-id="pg001_tx001">Original text</p><img data-id="pg001_im001" alt="Mago" src="images/pg001_im001.png">',
              },
            ],
          },
        },
        "page-sectioning": {
          pg001: {
            reasoning: "ok",
            sections: [
              {
                sectionId: "pg001_sec001",
                sectionType: "content",
                nodes: [],
                backgroundColor: "#fff",
                textColor: "#000",
                pageNumber: 1,
                isPruned: false,
              },
            ],
          },
        },
        "element-audio": {
          pg001: {
            entries: [{ nodeId: "pg001_im001", text: "Mago" }],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
        "text-catalog": {
          book: {
            entries: [
              { id: "pg001_tx001", text: "Original text", pageId: "pg001" },
              { id: "pg001_im001_audio", text: "Mago", pageId: "pg001" },
            ],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
        "text-catalog-translation": {
          fr: {
            entries: [
              { id: "pg001_tx001", text: "Texte original" },
              { id: "pg001_im001_audio", text: "Mago FR" },
              { id: "pg001_im001_audio_easy_read", text: "Mago facile" },
            ],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
        "element-audio": {
          pg001: {
            entries: [{ nodeId: "pg001_im001", text: "Mago" }],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
        "easy-read": {
          book: {
            generatedAt: "2026-01-02T00:00:00.000Z",
            blocks: [
              {
                pageId: "pg001",
                pageNumber: 1,
                sectionId: "pg001_sec001",
                sectionIndex: 0,
                sectionType: "content",
                entries: [
                  {
                    sourceId: "pg001_im001_audio",
                    easyReadId: "pg001_im001_audio_easy_read",
                    originalText: "Mago",
                    text: "Mago fácil",
                    pageId: "pg001",
                    sectionId: "pg001_sec001",
                    sectionIndex: 0,
                  },
                ],
              },
            ],
          },
        },
      },
    )

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en", "fr"],
      title: "Book Title",
      webAssetsDir,
    })

    const textsJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "i18n", "en", "texts.json"), "utf-8"),
    ) as Record<string, string>
    expect(textsJson.pg001_tx001).toBe("Original text")
    expect(textsJson).not.toHaveProperty("pg001_im001_audio")
    expect(textsJson).not.toHaveProperty("pg001_im001_audio_easy_read")

    const frTextsJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "i18n", "fr", "texts.json"), "utf-8"),
    ) as Record<string, string>
    expect(frTextsJson.pg001_tx001).toBe("Texte original")
    expect(frTextsJson).not.toHaveProperty("pg001_im001_audio")
    expect(frTextsJson).not.toHaveProperty("pg001_im001_audio_easy_read")
  })

  it("inserts quiz pages even when the anchor page has no rendered sections", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
      { pageId: "pg002", pageNumber: 2, text: "Page two" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [],
        },
        pg002: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: "<div>Second page</div>",
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 10,
              isPruned: false,
            },
          ],
        },
        pg002: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg002_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: null,
              isPruned: false,
            },
          ],
        },
      },
      "quiz-generation": {
        book: {
          generatedAt: "2026-01-01T00:00:00.000Z",
          language: "en",
          pagesPerQuiz: 3,
          quizzes: [
            {
              quizIndex: 0,
              afterPageId: "pg001",
              pageIds: ["pg001"],
              question: "What is 2+2?",
              options: [
                { text: "3", explanation: "Nope" },
                { text: "4", explanation: "Yes" },
              ],
              answerIndex: 1,
              reasoning: "...",
            },
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const pagesJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "pages.json"), "utf-8"),
    ) as Array<{ section_id: string; href: string; page_number?: number }>

    expect(pagesJson).toEqual([
      { section_id: "qz001", href: "qz001.html" },
      { section_id: "pg002_sec001", href: "pg002_sec001.html" },
    ])
    expect(fs.existsSync(path.join(bookDir, "adt", "index.html"))).toBe(true)

    const quizHtml = readFirstPage(path.join(bookDir, "adt"))
    expect((quizHtml.match(/<main\b/g) ?? [])).toHaveLength(1)
    expect(quizHtml).toContain('data-section-id="qz001"')
    expect(quizHtml).not.toContain('role="activity"')

    const roundTripManifest = AdtRoundTripManifest.parse(JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "manifest.json"), "utf-8"),
    ))
    expect(roundTripManifest.editingContract?.pageDataIds?.["qz001.html"])
      .toEqual(expect.arrayContaining(["qz001", "qz001_que", "qz001_o0", "qz001_o1"]))
    expect(roundTripManifest.editingContract?.activities).toEqual([{
      sectionId: "qz001",
      href: "qz001.html",
      type: "activity_quiz",
    }])
    expect(roundTripManifest.editingContract?.nonActivities).toEqual([])

    // SCORM adapter should include the quiz activity ID
    const scorm = fs.readFileSync(path.join(bookDir, "adt", "assets", "scorm.js"), "utf-8")
    expect(scorm).toContain('"qz001"')
  })

  it("names quiz pages by their stored id, not their position in the array", async () => {
    // A book that has had quizzes added and deleted: ids are sparse and no
    // longer ascend with the array. Everything the bundle exposes — filenames,
    // pages.json, the answer keys and the SCORM activity list — has to follow
    // the stored id, because that is what the book's already-generated
    // translations and audio files are named after.
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
      { pageId: "pg002", pageNumber: 2, text: "Page two" },
    ]

    const section = (sectionId: string, pageNumber: number | null) => ({
      reasoning: "ok",
      sections: [
        {
          sectionId,
          sectionType: "content",
          nodes: [],
          backgroundColor: "#fff",
          textColor: "#000",
          pageNumber,
          isPruned: false,
        },
      ],
    })

    const quiz = (quizId: string, afterPageId: string, question: string) => ({
      quizId,
      quizIndex: 0,
      afterPageId,
      pageIds: [afterPageId],
      question,
      options: [
        { text: "3", explanation: "Nope" },
        { text: "4", explanation: "Yes" },
      ],
      answerIndex: 1,
      reasoning: "...",
    })

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "ok", html: "<div>One</div>" },
          ],
        },
        pg002: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "ok", html: "<div>Two</div>" },
          ],
        },
      },
      "page-sectioning": {
        pg001: section("pg001_sec001", 1),
        pg002: section("pg002_sec001", 2),
      },
      "quiz-generation": {
        book: {
          generatedAt: "2026-01-01T00:00:00.000Z",
          language: "en",
          pagesPerQuiz: 3,
          quizzes: [
            // qz001 and qz002 were deleted at some point; qz004 was added
            // before qz003 and so sits earlier in the array.
            quiz("qz004", "pg001", "Which came later?"),
            quiz("qz003", "pg002", "Which came first?"),
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const pagesJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "pages.json"), "utf-8"),
    ) as Array<{ section_id: string; href: string }>

    // Reading order still follows the book; the *names* follow the stored ids.
    expect(pagesJson).toEqual([
      { section_id: "pg001_sec001", href: "pg001_sec001.html", page_number: 1 },
      { section_id: "qz004", href: "qz004.html" },
      { section_id: "pg002_sec001", href: "pg002_sec001.html", page_number: 2 },
      { section_id: "qz003", href: "qz003.html" },
    ])

    // The positional names must not exist at all — a `qz001.html` here would be
    // this book's first quiz served under a deleted quiz's identity.
    expect(fs.existsSync(path.join(bookDir, "adt", "qz004.html"))).toBe(true)
    expect(fs.existsSync(path.join(bookDir, "adt", "qz003.html"))).toBe(true)
    expect(fs.existsSync(path.join(bookDir, "adt", "qz001.html"))).toBe(false)
    expect(fs.existsSync(path.join(bookDir, "adt", "qz002.html"))).toBe(false)

    // Answer keys are catalog ids too, so they carry the same id.
    const quizHtml = fs.readFileSync(path.join(bookDir, "adt", "qz004.html"), "utf-8")
    expect(quizHtml).toContain('data-activity-item="qz004_o0"')
    expect(quizHtml).not.toContain("qz001_o0")

    const scorm = fs.readFileSync(path.join(bookDir, "adt", "assets", "scorm.js"), "utf-8")
    expect(scorm).toContain('"qz004"')
    expect(scorm).toContain('"qz003"')
    expect(scorm).not.toContain('"qz001"')
  })

  it("packages reader timecodes and enables word highlighting when timestamps exist", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(audioDir, "pg001_t001.mp3"), "audio")
    fs.writeFileSync(path.join(audioDir, "pg001_t001--secondary.mp3"), "audio-secondary")

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<p data-id="pg001_t001">Hello world</p>',
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
      "tts": {
        en: {
          entries: [
            {
              textId: "pg001_t001",
              language: "en",
              fileName: "pg001_t001.mp3",
              voice: "QK4xDwo9ESPHA4JNUpX3",
              model: "eleven_multilingual_v2",
              provider: "elevenlabs",
              cached: false,
            },
            {
              textId: "pg001_t001",
              language: "en",
              fileName: "pg001_t001--secondary.mp3",
              voice: "echo",
              voiceLabel: "Mateo",
              voiceSlot: "secondary",
              model: "gpt-4o-mini-tts",
              cached: false,
            },
          ],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      "core-tts-catalog": {
        en: {
          language: "en",
          generatedAt: "2026-01-01T00:00:00.000Z",
          entries: ["pg001_t001", "pg001_t002", "pg001_im001"].map((id) => ({
            id,
            displayText: id === "pg001_t001" ? "$x^2$" : id,
            speechText:
              id === "pg001_im001"
                ? null
                : id === "pg001_t001"
                  ? "x squared"
                  : id,
            changed: id === "pg001_t001",
            transformations: id === "pg001_t001" ? ["latex-to-speech"] : [],
            status: id === "pg001_im001" ? "failed" : "ready",
            failureReason: id === "pg001_im001" ? "Raw LaTeX remained" : undefined,
            generation: {
              mode: "unchanged",
              generatedAt: "2026-01-01T00:00:00.000Z",
              enabledTransformations: [],
              sourceTextHash: "source",
              contextHash: "context",
            },
          })),
        },
      },
      "tts-timestamps": {
        en: {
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
            "pg001_t001--secondary": {
              textId: "pg001_t001",
              language: "en",
              voiceSlot: "secondary",
              duration: 0.9,
              words: [
                { word: "Hello", start: 0, end: 0.4 },
                { word: "world", start: 0.4, end: 0.9 },
              ],
            },
          },
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
      speechConfig: { word_highlighting: true },
    })

    const timecodes = JSON.parse(
      fs.readFileSync(
        path.join(bookDir, "adt", "content", "i18n", "en", "timecode", "timecode_output.json"),
        "utf-8",
      ),
    ) as Record<string, unknown>
    expect(timecodes).toEqual({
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
    const audioVoices = JSON.parse(
      fs.readFileSync(
        path.join(bookDir, "adt", "content", "i18n", "en", "audio_voices.json"),
        "utf-8",
      ),
    )
    expect(audioVoices.voices.primary.audios).toEqual({
      pg001_t001: "pg001_t001.mp3",
    })
    expect(audioVoices.voices.primary.label).toBe("Tomás")
    expect(audioVoices.voices.secondary).toEqual({
      label: "Mateo",
      audios: { pg001_t001: "pg001_t001--secondary.mp3" },
    })
    const packaged = path.join(bookDir, "adt")
    const second = path.join(packaged, "content/i18n/en/audio/pg001_t001--secondary.mp3")
    const voiceFile = path.join(packaged, "content/i18n/en/audio_voices.json")
    const voiceBytes = fs.readFileSync(voiceFile), secondBytes = fs.readFileSync(second)
    expect(packageFilesAvailable(packaged)).toBe(true)
    for (const fault of ["missing", "empty", "symlink", "unsafe"] as const) {
      fs.unlinkSync(second)
      if (fault === "empty") fs.writeFileSync(second, "")
      if (fault === "symlink") fs.symlinkSync(path.join(audioDir, "pg001_t001--secondary.mp3"), second)
      if (fault === "unsafe") {
        fs.writeFileSync(second, secondBytes)
        fs.writeFileSync(voiceFile, JSON.stringify({ ...audioVoices, voices: { ...audioVoices.voices,
          secondary: { ...audioVoices.voices.secondary, audios: { pg001_t001: "../../../../../outside.mp3" } } } }))
      }
      expect(packageFilesAvailable(packaged), fault).toBe(false)
      fs.rmSync(second, { force: true }); fs.writeFileSync(second, secondBytes); fs.writeFileSync(voiceFile, voiceBytes)
      expect(packageFilesAvailable(packaged), `restored ${fault}`).toBe(true)
    }
    fs.unlinkSync(voiceFile)
    expect(packageFilesAvailable(packaged)).toBe(true)
    fs.writeFileSync(voiceFile, voiceBytes)
    const voiceTimecodes = JSON.parse(
      fs.readFileSync(
        path.join(bookDir, "adt", "content", "i18n", "en", "timecode", "timecode_voices.json"),
        "utf-8",
      ),
    )
    expect(voiceTimecodes.secondary.pg001_t001.timecodes[1].word_timestamps).toEqual([
      { text: "Hello", start: 0, end: 0.4 },
      { text: "world", start: 0.4, end: 0.9 },
    ])

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as { features: { highlight: boolean; voiceVariants: boolean } }
    expect(configJson.features.highlight).toBe(true)
    // #1157: the runtime requests the voice files only when this says so.
    expect(configJson.features.voiceVariants).toBe(true)

    const preloader = fs.readFileSync(
      path.join(bookDir, "adt", "assets", "offline-preloader.js"),
      "utf-8",
    )
    expect(preloader).toContain("timecode/timecode_output.json")
  })

  it("drops read-aloud excluded entries from audios.json and timecodes", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(audioDir, "pg001_t001.mp3"), "audio")
    fs.writeFileSync(path.join(audioDir, "pg001_t002.mp3"), "audio")
    fs.writeFileSync(path.join(audioDir, "pg001_im001.mp3"), "audio")

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const ttsEntry = (textId: string) => ({
      textId,
      language: "en",
      fileName: `${textId}.mp3`,
      voice: "alloy",
      model: "gpt-4o-mini-tts",
      cached: false,
    })
    const timestampEntry = (textId: string) => ({
      textId,
      language: "en",
      duration: 0.5,
      words: [{ word: "Hello", start: 0, end: 0.5 }],
    })

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<p data-id="pg001_t001">Kept</p><p data-id="pg001_t002">Muted</p>',
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
      "tts": {
        en: {
          entries: [ttsEntry("pg001_t001"), ttsEntry("pg001_t002"), ttsEntry("pg001_im001")],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      "core-tts-catalog": {
        en: {
          language: "en",
          generatedAt: "2026-01-01T00:00:00.000Z",
          entries: ["pg001_t001", "pg001_t002", "pg001_im001"].map((id) => ({
            id,
            displayText: id === "pg001_t001" ? "$x^2$" : id,
            speechText:
              id === "pg001_im001"
                ? null
                : id === "pg001_t001"
                  ? "x squared"
                  : id,
            changed: id === "pg001_t001",
            transformations: id === "pg001_t001" ? ["latex-to-speech"] : [],
            status: id === "pg001_im001" ? "failed" : "ready",
            failureReason: id === "pg001_im001" ? "Raw LaTeX remained" : undefined,
            generation: {
              mode: "unchanged",
              generatedAt: "2026-01-01T00:00:00.000Z",
              enabledTransformations: [],
              sourceTextHash: "source",
              contextHash: "context",
            },
          })),
        },
      },
      "tts-timestamps": {
        en: {
          entries: {
            pg001_t001: timestampEntry("pg001_t001"),
            pg001_t002: timestampEntry("pg001_t002"),
            pg001_im001: timestampEntry("pg001_im001"),
          },
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
      speechConfig: {
        word_highlighting: true,
        excluded_text_ids: ["pg001_t002"],
        excluded_categories: ["captions"],
      },
    })

    const audios = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "i18n", "en", "audios.json"), "utf-8"),
    ) as Record<string, string>
    expect(audios).toEqual({ pg001_t001: "pg001_t001.mp3" })

    const speechTexts = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "i18n", "en", "speech_texts.json"), "utf-8"),
    ) as Record<string, string>
    expect(speechTexts).toEqual({
      pg001_t001: "x squared",
      pg001_t002: "pg001_t002",
    })

    const bundledAudioDir = path.join(bookDir, "adt", "content", "i18n", "en", "audio")
    expect(fs.existsSync(path.join(bundledAudioDir, "pg001_t001.mp3"))).toBe(true)
    expect(fs.existsSync(path.join(bundledAudioDir, "pg001_t002.mp3"))).toBe(false)
    expect(fs.existsSync(path.join(bundledAudioDir, "pg001_im001.mp3"))).toBe(false)

    const timecodes = JSON.parse(
      fs.readFileSync(
        path.join(bookDir, "adt", "content", "i18n", "en", "timecode", "timecode_output.json"),
        "utf-8",
      ),
    ) as Record<string, unknown>
    expect(Object.keys(timecodes)).toEqual(["pg001_t001"])
  })

  it("AC-2: remaps authored element audio to the element id", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(audioDir, "pg001_im001_audio.mp3"), "audio")
    fs.writeFileSync(path.join(audioDir, "pg001_im001_audio--secondary.mp3"), "audio-secondary")
    fs.writeFileSync(path.join(audioDir, "pg001_im001_easy_read.mp3"), "audio-easy-read")
    fs.writeFileSync(path.join(audioDir, "pg001_im001.mp3"), "caption-audio")

    const pages: PageData[] = [{ pageId: "pg001", pageNumber: 1, text: "Page one" }]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<img data-id="pg001_im001" alt="Mago" />',
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
      "element-audio": {
        pg001: {
          entries: [{ nodeId: "pg001_im001", text: "Mago" }],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      "core-tts-catalog": {
        en: {
          language: "en",
          generatedAt: "2026-01-01T00:00:00.000Z",
          entries: [
            {
              id: "pg001_im001_audio",
              displayText: "Mago",
              speechText: "Mago",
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
            },
            {
              id: "pg001_im001_easy_read",
              displayText: "Mago easy",
              speechText: "Mago easy",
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
            },
            {
              // The image's own caption is a different catalog entry; the
              // authored script must still win under the element id.
              id: "pg001_im001",
              displayText: "Caption",
              speechText: "Caption speech",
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
            },
          ],
        },
      },
      tts: {
        en: {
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
              textId: "pg001_im001_audio",
              language: "en",
              fileName: "pg001_im001_audio--secondary.mp3",
              voice: "shimmer",
              voiceSlot: "secondary",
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
              // Written after the authored entry: the post-pass, not the order,
              // decides the winner under `pg001_im001`.
              textId: "pg001_im001",
              language: "en",
              fileName: "pg001_im001.mp3",
              voice: "alloy",
              model: "gpt-4o-mini-tts",
              cached: false,
            },
          ],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      "tts-timestamps": {
        en: {
          entries: {
            pg001_im001_audio: {
              textId: "pg001_im001_audio",
              language: "en",
              duration: 0.5,
              words: [{ word: "Mago", start: 0, end: 0.5 }],
            },
          },
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
      speechConfig: { word_highlighting: true },
    })

    const localeDir = path.join(bookDir, "adt", "content", "i18n", "en")

    // Audio and speech publish under the element's own id, not the synthetic one.
    const audios = JSON.parse(
      fs.readFileSync(path.join(localeDir, "audios.json"), "utf-8"),
    ) as Record<string, string>
    expect(audios).toEqual({ pg001_im001: "pg001_im001_audio.mp3" })

    const speechTexts = JSON.parse(
      fs.readFileSync(path.join(localeDir, "speech_texts.json"), "utf-8"),
    ) as Record<string, string>
    expect(speechTexts).toEqual({ pg001_im001: "Mago" })

    // The optional manifest lists exactly the authored elements with audio.
    const elementAudio = JSON.parse(
      fs.readFileSync(path.join(localeDir, "element_audio.json"), "utf-8"),
    ) as string[]
    expect(elementAudio).toEqual(["pg001_im001"])

    // Both narrator slots publish under the element id too.
    const voices = JSON.parse(
      fs.readFileSync(path.join(localeDir, "audio_voices.json"), "utf-8"),
    ) as { voices: Record<string, { audios: Record<string, string> }> }
    expect(voices.voices.primary.audios).toEqual({ pg001_im001: "pg001_im001_audio.mp3" })
    expect(voices.voices.secondary.audios).toEqual({
      pg001_im001: "pg001_im001_audio--secondary.mp3",
    })

    // The authored script is speech, not display text.
    const texts = JSON.parse(
      fs.readFileSync(path.join(localeDir, "texts.json"), "utf-8"),
    ) as Record<string, string>
    expect(texts.pg001_im001_audio).toBeUndefined()
    expect(texts.pg001_im001).toBeUndefined()

    // No word timecodes for an authored element script (block highlight only).
    const timecodes = JSON.parse(
      fs.readFileSync(path.join(localeDir, "timecode", "timecode_output.json"), "utf-8"),
    ) as Record<string, unknown>
    expect(Object.keys(timecodes)).toEqual([])

    // The offline preloader must inline the manifest too, or a file:// export
    // silently loses the authored audio.
    const preloader = fs.readFileSync(
      path.join(bookDir, "adt", "assets", "offline-preloader.js"),
      "utf-8",
    )
    expect(preloader).toContain(
      '"./content/i18n/en/element_audio.json":["pg001_im001"]',
    )
  })

  it("AC-9: leaves the static page HTML unchanged when an authored script is packaged", async () => {
    const pages: PageData[] = [{ pageId: "pg001", pageNumber: 1, text: "Page one" }]
    const nodeData = {
      "web-rendering": {
        pg001: {
          sections: [{
            sectionIndex: 0,
            sectionType: "content",
            reasoning: "ok",
            html: '<img data-id="pg001_im001" alt="Mago" />',
          }],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [{
            sectionId: "pg001_sec001",
            sectionType: "content",
            nodes: [],
            backgroundColor: "#fff",
            textColor: "#000",
            pageNumber: 1,
            isPruned: false,
          }],
        },
      },
    }
    const webAssetsDir = path.join(tmpDir, "assets-web")
    createWebAssets(webAssetsDir)
    const audioDir = path.join(tmpDir, "with-script", "audio", "en")
    fs.mkdirSync(audioDir, { recursive: true })
    fs.writeFileSync(path.join(audioDir, "pg001_im001_audio.mp3"), "audio")

    async function packageInto(name: string, storage: Storage) {
      const bookDir = path.join(tmpDir, name)
      fs.mkdirSync(bookDir, { recursive: true })
      await packageAdtWeb(storage, {
        bookDir,
        label: name,
        language: "en",
        outputLanguages: ["en"],
        title: "Book Title",
        webAssetsDir,
        speechConfig: { word_highlighting: true },
      })
      return {
        html: readFirstPage(path.join(bookDir, "adt")),
        localeDir: path.join(bookDir, "adt", "content", "i18n", "en"),
      }
    }

    const baseline = await packageInto("no-script", createMockStorage(pages, nodeData))
    const authored = await packageInto("with-script", createMockStorage(pages, {
      ...nodeData,
      "element-audio": {
        pg001: {
          entries: [{ nodeId: "pg001_im001", text: "Mago" }],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      "core-tts-catalog": { en: readyCoreTtsCatalog("pg001_im001_audio") },
      tts: {
        en: {
          entries: [{
            textId: "pg001_im001_audio",
            language: "en",
            fileName: "pg001_im001_audio.mp3",
            voice: "alloy",
            model: "gpt-4o-mini-tts",
            cached: false,
          }],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    }))

    // The script really published: the runtime manifest is there.
    expect(JSON.parse(fs.readFileSync(
      path.join(authored.localeDir, "element_audio.json"),
      "utf-8",
    ))).toEqual(["pg001_im001"])

    // tabindex, role and the badge are runtime-only; packaging must not add
    // them, or the axe audit would be looking at different HTML.
    expect(authored.html).toBe(baseline.html)
    expect(authored.html).not.toContain("tabindex")
    expect(authored.html).not.toContain("data-element-audio-badge")
  })

  it("AC-18: an authored script replaces the element's easy-read audio and speech", async () => {
    const bookDir = path.join(tmpDir, "easy-book")
    const webAssetsDir = path.join(tmpDir, "easy-assets-web")
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(audioDir, "pg001_im001_audio.mp3"), "audio")
    fs.writeFileSync(path.join(audioDir, "pg001_im001_audio--secondary.mp3"), "audio-secondary")
    fs.writeFileSync(path.join(audioDir, "pg001_im001_easy_read.mp3"), "audio-easy-read")
    fs.writeFileSync(path.join(audioDir, "pg001_im001.mp3"), "caption-audio")

    const pages: PageData[] = [{ pageId: "pg001", pageNumber: 1, text: "Page one" }]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<img data-id="pg001_im001" alt="Mago" />',
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
      "element-audio": {
        pg001: {
          entries: [{ nodeId: "pg001_im001", text: "Mago" }],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      "core-tts-catalog": {
        en: {
          language: "en",
          generatedAt: "2026-01-01T00:00:00.000Z",
          entries: [
            {
              id: "pg001_im001_audio",
              displayText: "Mago",
              speechText: "Mago",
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
            },
            {
              id: "pg001_im001_easy_read",
              displayText: "Mago easy",
              speechText: "Mago easy",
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
            },
            {
              // The image's own caption is a different catalog entry; the
              // authored script must still win under the element id.
              id: "pg001_im001",
              displayText: "Caption",
              speechText: "Caption speech",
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
            },
          ],
        },
      },
      tts: {
        en: {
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
              textId: "pg001_im001_audio",
              language: "en",
              fileName: "pg001_im001_audio--secondary.mp3",
              voice: "shimmer",
              voiceSlot: "secondary",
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
              // Written after the authored entry: the post-pass, not the order,
              // decides the winner under `pg001_im001`.
              textId: "pg001_im001",
              language: "en",
              fileName: "pg001_im001.mp3",
              voice: "alloy",
              model: "gpt-4o-mini-tts",
              cached: false,
            },
          ],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      "text-catalog": {
        book: {
          entries: [{ id: "pg001_im001", text: "Caption", pageId: "pg001" }],
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
      "easy-read": {
        book: {
          generatedAt: "2026-01-02T00:00:00.000Z",
          blocks: [
            {
              pageId: "pg001",
              pageNumber: 1,
              sectionId: "pg001_sec001",
              sectionIndex: 0,
              sectionType: "content",
              entries: [
                {
                  sourceId: "pg001_im001",
                  easyReadId: "pg001_im001_easy_read",
                  originalText: "Caption",
                  text: "Mago easy",
                  pageId: "pg001",
                  sectionId: "pg001_sec001",
                  sectionIndex: 0,
                },
              ],
            },
          ],
        },
      },
      "tts-timestamps": {
        en: {
          entries: {
            pg001_im001_audio: {
              textId: "pg001_im001_audio",
              language: "en",
              duration: 0.5,
              words: [{ word: "Mago", start: 0, end: 0.5 }],
            },
          },
          generatedAt: "2026-01-01T00:00:00.000Z",
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const localeDir = path.join(bookDir, "adt", "content", "i18n", "en")
    const read = (file: string) =>
      JSON.parse(fs.readFileSync(path.join(localeDir, file), "utf-8")) as Record<string, unknown>

    // Easy Read is on for this book, so its text is present; the element's
    // easy-read speech and audio are not, because the authored script wins.
    expect((read("texts.json") as Record<string, string>).pg001_im001_easy_read).toBe("Mago easy")
    expect(read("audios.json")).toEqual({ pg001_im001: "pg001_im001_audio.mp3" })
    expect(read("speech_texts.json")).toEqual({ pg001_im001: "Mago" })
    const voices = read("audio_voices.json") as { voices: Record<string, { audios: Record<string, string> }> }
    expect(voices.voices.primary.audios).toEqual({ pg001_im001: "pg001_im001_audio.mp3" })
    expect(voices.voices.secondary.audios).toEqual({ pg001_im001: "pg001_im001_audio--secondary.mp3" })
  })

  it("AC-21: a muted authored script keeps the caption speech text", async () => {
    const bookDir = path.join(tmpDir, "muted-book")
    const webAssetsDir = path.join(tmpDir, "muted-assets-web")
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(audioDir, "pg001_im001_audio.mp3"), "audio")
    fs.writeFileSync(path.join(audioDir, "pg001_im001.mp3"), "caption-audio")

    const coreEntry = (id: string, speechText: string) => ({
      id,
      displayText: speechText,
      speechText,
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
    })

    const storage = createMockStorage(
      [{ pageId: "pg001", pageNumber: 1, text: "Page one" }],
      {
        "web-rendering": {
          pg001: {
            sections: [
              {
                sectionIndex: 0,
                sectionType: "content",
                reasoning: "ok",
                html: '<p data-id="pg001_im001">Caption</p>',
              },
            ],
          },
        },
        "page-sectioning": {
          pg001: {
            reasoning: "ok",
            sections: [
              {
                sectionId: "pg001_sec001",
                sectionType: "content",
                nodes: [],
                backgroundColor: "#fff",
                textColor: "#000",
                pageNumber: 1,
                isPruned: false,
              },
            ],
          },
        },
        "element-audio": {
          pg001: {
            entries: [{ nodeId: "pg001_im001", text: "Mago" }],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
        "core-tts-catalog": {
          en: {
            language: "en",
            generatedAt: "2026-01-01T00:00:00.000Z",
            entries: [
              coreEntry("pg001_im001_audio", "Mago"),
              coreEntry("pg001_im001", "Caption speech"),
            ],
          },
        },
        tts: {
          en: {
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
                textId: "pg001_im001",
                language: "en",
                fileName: "pg001_im001.mp3",
                voice: "alloy",
                model: "gpt-4o-mini-tts",
                cached: false,
              },
            ],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
      },
    )

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
      speechConfig: { word_highlighting: true, excluded_text_ids: ["pg001_im001_audio"] },
    })

    const localeDir = path.join(bookDir, "adt", "content", "i18n", "en")
    const audios = JSON.parse(
      fs.readFileSync(path.join(localeDir, "audios.json"), "utf-8"),
    ) as Record<string, string>
    expect(audios).toEqual({ pg001_im001: "pg001_im001.mp3" })

    const speechTexts = JSON.parse(
      fs.readFileSync(path.join(localeDir, "speech_texts.json"), "utf-8"),
    ) as Record<string, string>
    expect(speechTexts).toEqual({ pg001_im001: "Caption speech" })
    expect(fs.existsSync(path.join(localeDir, "element_audio.json"))).toBe(false)
  })

  it("AC-14/AC-24: a legacy image id ending _audio is not remapped", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(audioDir, "pg003_im007_audio.mp3"), "audio")
    fs.writeFileSync(path.join(audioDir, "pg003_im007_audio--secondary.mp3"), "audio-secondary")

    const storage = createMockStorage(
      [{ pageId: "pg003", pageNumber: 1, text: "Page three" }],
      {
        "web-rendering": {
          pg003: {
            sections: [
              {
                sectionIndex: 0,
                sectionType: "images_only",
                reasoning: "ok",
                html: '<img data-id="pg003_im007_audio" alt="Mago" />',
              },
            ],
          },
        },
        "page-sectioning": {
          pg003: {
            reasoning: "ok",
            sections: [
              {
                sectionId: "pg003_sec001",
                sectionType: "images_only",
                nodes: [],
                backgroundColor: "#fff",
                textColor: "#000",
                pageNumber: 1,
                isPruned: false,
              },
            ],
          },
        },
        "image-captioning": {
          pg003: {
            captions: [{ imageId: "pg003_im007_audio", caption: "Mago" }],
          },
        },
        "core-tts-catalog": { en: readyCoreTtsCatalog("pg003_im007_audio") },
        tts: {
          en: {
            entries: [
              {
                textId: "pg003_im007_audio",
                language: "en",
                fileName: "pg003_im007_audio.mp3",
                voice: "alloy",
                model: "gpt-4o-mini-tts",
                cached: false,
              },
              {
                textId: "pg003_im007_audio",
                language: "en",
                fileName: "pg003_im007_audio--secondary.mp3",
                voice: "shimmer",
                voiceSlot: "secondary",
                model: "gpt-4o-mini-tts",
                cached: false,
              },
            ],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
        "tts-timestamps": {
          en: {
            entries: {
              pg003_im007_audio: {
                textId: "pg003_im007_audio",
                language: "en",
                duration: 0.5,
                words: [{ word: "Mago", start: 0, end: 0.5 }],
              },
            },
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
      },
    )

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
      speechConfig: { word_highlighting: true },
    })

    const localeDir = path.join(bookDir, "adt", "content", "i18n", "en")
    const audios = JSON.parse(
      fs.readFileSync(path.join(localeDir, "audios.json"), "utf-8"),
    ) as Record<string, string>
    expect(audios).toEqual({ pg003_im007_audio: "pg003_im007_audio.mp3" })

    const speechTexts = JSON.parse(
      fs.readFileSync(path.join(localeDir, "speech_texts.json"), "utf-8"),
    ) as Record<string, string>
    expect(speechTexts).toEqual({ pg003_im007_audio: "pg003_im007_audio" })

    const voices = JSON.parse(
      fs.readFileSync(path.join(localeDir, "audio_voices.json"), "utf-8"),
    ) as { voices: Record<string, { audios: Record<string, string> }> }
    expect(voices.voices.primary.audios).toEqual({ pg003_im007_audio: "pg003_im007_audio.mp3" })
    expect(voices.voices.secondary.audios).toEqual({
      pg003_im007_audio: "pg003_im007_audio--secondary.mp3",
    })

    // No authored artifact -> no manifest, and nothing for the preloader.
    expect(fs.existsSync(path.join(localeDir, "element_audio.json"))).toBe(false)
    const preloader = fs.readFileSync(
      path.join(bookDir, "adt", "assets", "offline-preloader.js"),
      "utf-8",
    )
    expect(preloader).not.toContain("element_audio.json")

    // The caption keeps its word timings.
    const timecodes = JSON.parse(
      fs.readFileSync(path.join(localeDir, "timecode", "timecode_output.json"), "utf-8"),
    ) as Record<string, unknown>
    expect(Object.keys(timecodes)).toEqual(["pg003_im007_audio"])
  })

  it("emits defaultSettings and lockedSettings in config.json when provided", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    await packageAdtWeb(createMinimalStorage(), {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book",
      webAssetsDir,
      defaultSettings: {
        dockLayout: { width: "compact", position: "top", align: "center" },
        theme: "light",
        iconSize: "lg",
        reduceMotion: true,
      },
      lockedSettings: ["dockLayout", "theme", "iconSize", "reduceMotion"],
    })

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as {
      defaultSettings: {
        dockLayout: { width: string; position: string; align: string }
        theme: string
        iconSize: string
        reduceMotion: boolean
      }
      lockedSettings: string[]
    }
    expect(configJson.defaultSettings.dockLayout).toEqual({
      width: "compact",
      position: "top",
      align: "center",
    })
    expect(configJson.defaultSettings.theme).toBe("light")
    expect(configJson.defaultSettings.iconSize).toBe("lg")
    expect(configJson.defaultSettings.reduceMotion).toBe(true)
    expect(configJson.lockedSettings).toEqual([
      "dockLayout",
      "theme",
      "iconSize",
      "reduceMotion",
    ])
  })

  it("omits defaultSettings and lockedSettings when not provided", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    await packageAdtWeb(createMinimalStorage(), {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book",
      webAssetsDir,
    })

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as Record<string, unknown>
    expect(configJson.defaultSettings).toBeUndefined()
    expect(configJson.lockedSettings).toBeUndefined()
  })

  it("omits lockedSettings when given an empty array", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    await packageAdtWeb(createMinimalStorage(), {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book",
      webAssetsDir,
      lockedSettings: [],
    })

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as Record<string, unknown>
    expect(configJson.lockedSettings).toBeUndefined()
  })

  it("enables highlight fallback when TTS exists without stored word timestamps", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(audioDir, "pg001_t001.mp3"), "audio")

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<p data-id="pg001_t001">Hello, world.</p>',
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
      "tts": {
        en: {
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
        },
      },
      "core-tts-catalog": { en: readyCoreTtsCatalog("pg001_t001") },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
      speechConfig: { word_highlighting: true },
    })

    const timecodes = JSON.parse(
      fs.readFileSync(
        path.join(bookDir, "adt", "content", "i18n", "en", "timecode", "timecode_output.json"),
        "utf-8",
      ),
    ) as Record<string, unknown>
    expect(timecodes).toEqual({})

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as { features: { readAloud: boolean; highlight: boolean } }
    expect(configJson.features.readAloud).toBe(true)
    expect(configJson.features.highlight).toBe(true)
  })

  it("uses explicit glossary ids when building translated glossary json", () => {
    const glossaryJson = buildGlossaryJson(
      {
        items: [
          {
            id: "gl_manual_soil",
            source: "manual",
            word: "Soil",
            definition: "The top layer of earth",
            variations: ["soils"],
            emojis: ["🪨"],
          },
        ],
        pageCount: 1,
        generatedAt: "2026-01-01T00:00:00.000Z",
      },
      undefined,
      {
        gl_manual_soil: "Sol",
        gl_manual_soil_def: "La couche superieure de la terre",
      },
      false,
    )

    expect(glossaryJson).toEqual({
      Sol: {
        word: "Sol",
        definition: "La couche superieure de la terre",
        variations: ["soils"],
        emoji: "🪨",
        id: "gl_manual_soil",
      },
    })
  })

  it("carries the term picture and sign-language video hrefs into glossary json", () => {
    const glossaryJson = buildGlossaryJson(
      {
        items: [
          {
            id: "gl001",
            source: "ai",
            word: "volcano",
            definition: "A mountain that erupts",
            variations: [],
            emojis: ["🌋"],
            imageId: "pg003_im001",
          },
        ],
        pageCount: 1,
        generatedAt: "2026-01-01T00:00:00.000Z",
      },
      undefined,
      {},
      true,
      new Map([["pg003_im001", "images/pg003_im001.png"]]),
      new Map([["gl001", "content/i18n/en/video/sl_gl001.mp4"]]),
    )

    expect(glossaryJson["volcano"]).toEqual({
      word: "volcano",
      definition: "A mountain that erupts",
      variations: [],
      emoji: "🌋",
      id: "gl001",
      image: "images/pg003_im001.png",
      video: "content/i18n/en/video/sl_gl001.mp4",
    })
  })

  it("disables word-level highlight when speech.word_highlighting is false", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(audioDir, "pg001_t001.mp3"), "audio")

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<p data-id="pg001_t001">Hello, world.</p>',
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
      "tts": {
        en: {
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
        },
      },
      "core-tts-catalog": { en: readyCoreTtsCatalog("pg001_t001") },
      "tts-timestamps": {
        en: {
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
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
      speechConfig: { word_highlighting: false },
    })

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as { features: { readAloud: boolean; highlight: boolean } }
    expect(configJson.features.readAloud).toBe(true)
    expect(configJson.features.highlight).toBe(false)

    const timecodes = JSON.parse(
      fs.readFileSync(
        path.join(bookDir, "adt", "content", "i18n", "en", "timecode", "timecode_output.json"),
        "utf-8",
      ),
    ) as Record<string, unknown>
    expect(timecodes).toEqual({})
  })

  it("AC-2/AC-5/AC-14: keeps legacy _audio timecodes and withholds authored ones through packageAdtWeb", async () => {
    const bookDir = path.join(tmpDir, "timecode-book")
    const webAssetsDir = path.join(tmpDir, "timecode-assets-web")
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(audioDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(audioDir, "pg001_im001_audio.mp3"), "authored")
    fs.writeFileSync(path.join(audioDir, "pg003_im007_audio.mp3"), "legacy")

    const ready = (id: string, text: string) => ({
      id,
      displayText: text,
      speechText: text,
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
    })

    const storage = createMockStorage(
      [
        { pageId: "pg001", pageNumber: 1, text: "Page one" },
        { pageId: "pg003", pageNumber: 3, text: "Page three" },
      ],
      {
        "web-rendering": {
          pg001: {
            sections: [{
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<img data-id="pg001_im001" alt="Mago" />',
            }],
          },
          pg003: {
            sections: [{
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<p data-id="pg003_im007_audio">Legacy caption</p>',
            }],
          },
        },
        "page-sectioning": {
          pg001: {
            reasoning: "ok",
            sections: [{
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            }],
          },
          pg003: {
            reasoning: "ok",
            sections: [{
              sectionId: "pg003_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 3,
              isPruned: false,
            }],
          },
        },
        "element-audio": {
          pg001: {
            entries: [{ nodeId: "pg001_im001", text: "Mago" }],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
        "core-tts-catalog": {
          en: {
            language: "en",
            generatedAt: "2026-01-01T00:00:00.000Z",
            entries: [
              ready("pg001_im001_audio", "Mago"),
              ready("pg003_im007_audio", "Legacy caption"),
            ],
          },
        },
        tts: {
          en: {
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
                textId: "pg003_im007_audio",
                language: "en",
                fileName: "pg003_im007_audio.mp3",
                voice: "alloy",
                model: "gpt-4o-mini-tts",
                cached: false,
              },
            ],
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
        "tts-timestamps": {
          en: {
            entries: {
              pg001_im001_audio: {
                textId: "pg001_im001_audio",
                language: "en",
                duration: 0.5,
                words: [{ word: "Mago", start: 0, end: 0.5 }],
              },
              pg003_im007_audio: {
                textId: "pg003_im007_audio",
                language: "en",
                duration: 0.5,
                words: [{ word: "Legacy", start: 0, end: 0.5 }],
              },
            },
            generatedAt: "2026-01-01T00:00:00.000Z",
          },
        },
      },
    )

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
      speechConfig: { word_highlighting: true },
    })

    const timecodes = JSON.parse(
      fs.readFileSync(
        path.join(bookDir, "adt", "content", "i18n", "en", "timecode", "timecode_output.json"),
        "utf-8",
      ),
    ) as Record<string, unknown>
    expect(Object.keys(timecodes)).toEqual(["pg003_im007_audio"])
  })

  it("sets activities true in config.json when a section has an activity type", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "activity_multiple_choice",
              reasoning: "ok",
              html: '<section role="activity"><div>Pick one</div></section>',
              activityAnswers: { "item-1": true },
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "activity_multiple_choice",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as { features: { activities: boolean } }
    expect(configJson.features.activities).toBe(true)

    const activityHtml = readFirstPage(path.join(bookDir, "adt"))
    expect(activityHtml).not.toContain('role="activity"')
  })

  it("does not use source caption text as an alt fallback when the caption store has no description", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    const imagesDir = path.join(bookDir, "images")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(imagesDir, { recursive: true })
    createWebAssets(webAssetsDir)
    fs.writeFileSync(path.join(imagesDir, "pg001_im001.png"), "pngdata")

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<section data-section-type="content" data-section-id="pg001_sec001"><img data-id="pg001_im001" src="/api/books/book/images/pg001_im001"></section>',
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [
                {
                  nodeId: "pg001_sec001_ig001",
                  isPruned: false,
                  structure: "image_group",
                  children: [
                    {
                      nodeId: "pg001_im001",
                      isPruned: false,
                      role: "image",
                    },
                    {
                      nodeId: "pg001_gp001_tx001",
                      isPruned: false,
                      role: "caption",
                      text: "A lifecycle diagram with six stages",
                    },
                  ],
                },
              ],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const pageHtml = readFirstPage(path.join(bookDir, "adt"))
    expect(pageHtml).toContain('alt=""')
    expect(pageHtml).not.toContain('alt="A lifecycle diagram with six stages"')
  })

  it("sets activities true from the rendered section type, not the sectioning's", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "activity_multiple_choice",
              reasoning: "ok",
              html: '<section role="activity"><div>Pick one</div></section>',
              activityAnswers: { "item-1": true },
            },
          ],
        },
      },
      // Sectioning says "content" while the rendering says activity — the
      // rendered type must win.
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const configJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "assets", "config.json"), "utf-8"),
    ) as { features: { activities: boolean } }
    expect(configJson.features.activities).toBe(true)
  })

  it("warns instead of silently dropping a rendered section with no sectioning row", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    // Rendering has two entries, sectioning only one — the state a
    // `page-sectioning` version restore leaves behind, since restoring does not
    // resync `web-rendering`. Index 1 has no id to package under.
    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "ok", html: "<section><p>Kept</p></section>" },
            { sectionIndex: 1, sectionType: "content", reasoning: "ok", html: "<section><p>Orphan</p></section>" },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    const messages: string[] = []
    const result = await packageAdtWeb(
      storage,
      {
        bookDir,
        label: "book",
        language: "en",
        outputLanguages: ["en"],
        title: "Book Title",
        webAssetsDir,
      },
      {
        emit: (event) => {
          if (event.type === "step-progress") messages.push(event.message)
        },
      },
    )

    // The orphan is still skipped — a positional `_sec002` guess could collide
    // with a real id — but the drop is now reported rather than invisible.
    const pageList = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "pages.json"), "utf-8"),
    ) as Array<{ section_id: string }>
    expect(pageList.map((p) => p.section_id)).toEqual(["pg001_sec001"])

    // The returned warnings are the load-bearing channel: the API packaging and
    // export flows pass no progress sink at all, and the CLI's sink drops
    // messages that carry no page counters. A `progress`-only warning reaches
    // nobody.
    expect(result.warnings).toEqual([
      { kind: "orphaned-rendering", pageId: "pg001", sectionIndex: 1 },
    ])

    const warning = messages.find((m) => m.startsWith("Warning:"))
    expect(warning).toContain("skipped 1 rendered section(s) with no verified section owner")
    expect(warning).toContain("pg001[1]")
  })

  it("reports every section of a page whose sectioning row is missing entirely", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
      { pageId: "pg002", pageNumber: 2, text: "Page two" },
    ]

    // pg002 has a rendering but no sectioning row at all — the shape
    // `getRenderSectioning` also returns for a row that fails to parse. Every
    // one of its sections is unpackageable, so the whole page vanishes from the
    // bundle; that must not be silent.
    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "ok", html: "<section><p>Kept</p></section>" },
          ],
        },
        pg002: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "ok", html: "<section><p>Lost</p></section>" },
            { sectionIndex: 1, sectionType: "content", reasoning: "ok", html: "<section><p>Also lost</p></section>" },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    const result = await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const pageList = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "pages.json"), "utf-8"),
    ) as Array<{ section_id: string }>
    expect(pageList.map((p) => p.section_id)).toEqual(["pg001_sec001"])

    expect(result.warnings).toEqual([
      { kind: "orphaned-rendering", pageId: "pg002", sectionIndex: 0 },
      { kind: "orphaned-rendering", pageId: "pg002", sectionIndex: 1 },
      { kind: "missing-storyboard", pageId: "pg002" },
    ])
  })

  it("reports no warnings when rendering and sectioning agree", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const storage = createMockStorage([
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ], {
      "web-rendering": {
        pg001: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "ok", html: "<section><p>Kept</p></section>" },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    const result = await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    expect(result.warnings).toEqual([])
  })

  it("converts LaTeX math to MathML in output HTML and does not include MathJax script", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: '<div>The area is $\\pi r^2$ and the fraction is $$\\frac{1}{2}$$</div>',
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Math Book",
      webAssetsDir,
    })

    const pageHtml = readFirstPage(path.join(bookDir, "adt"))
    // LaTeX should be replaced with MathML
    expect(pageHtml).toContain("<math")
    expect(pageHtml).not.toContain("$\\pi r^2$")
    expect(pageHtml).not.toContain("$$\\frac{1}{2}$$")
    // MathJax script should not be included (we use static MathML now)
    expect(pageHtml).not.toContain("mathjax")
  })

  it("orders rendered sections by sectionIndex before writing pages.json", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 1,
              sectionType: "content",
              reasoning: "ok",
              html: "<div>Second section</div>",
            },
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html: "<div>First section</div>",
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
            {
              sectionId: "pg001_sec002",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const pagesJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "pages.json"), "utf-8"),
    ) as Array<{ section_id: string; href: string; page_number?: number }>
    expect(pagesJson).toEqual([
      { section_id: "pg001_sec001", href: "pg001_sec001.html", page_number: 1 },
      { section_id: "pg001_sec002", href: "pg001_sec002.html", page_number: 1 },
    ])
  })

  it("writes index.html as a redirect to the first page, not as a page itself", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [{ pageId: "pg001", pageNumber: 1, text: "Page one" }]
    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "", html: "<p>First</p>" },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const adtDir = path.join(bookDir, "adt")
    const pagesJson = JSON.parse(
      fs.readFileSync(path.join(adtDir, "content", "pages.json"), "utf-8"),
    ) as Array<{ href: string }>

    // The page is named by its id; index.html is not a reading-order entry.
    expect(pagesJson.map((p) => p.href)).toEqual(["pg001_sec001.html"])
    expect(fs.existsSync(path.join(adtDir, "pg001_sec001.html"))).toBe(true)

    const stub = fs.readFileSync(path.join(adtDir, "index.html"), "utf-8")
    expect(stub).toContain('content="0; url=pg001_sec001.html"')
    expect(stub).toContain('href="pg001_sec001.html"')
    const dom = new JSDOM(stub)
    const document = dom.window.document
    // A static refresh must not compete with the URL-preserving JS redirect.
    const refresh = document.querySelector('meta[http-equiv="refresh"]')
    expect(refresh?.parentElement?.tagName).toBe("NOSCRIPT")
    expect(refresh?.getAttribute("content")).toBe("0; url=pg001_sec001.html")
    const script = document.querySelector("script")!.textContent!
    for (const [search, hash] of [
      ["", ""],
      ["?embed=1", ""],
      ["", "#pg001_n001"],
      ["?embed=1&v=42", "#glossary=Hello%20world"],
    ]) {
      const destinations: string[] = []
      runInNewContext(script, {
        document,
        location: { search, hash, replace: (url: string) => destinations.push(url) },
      })
      const expected = `pg001_sec001.html${search}${hash}`
      expect(destinations).toEqual([expected])
      expect(document.getElementById("entry-link")?.getAttribute("href")).toBe(expected)
    }
    dom.window.close()
    // It is a redirect, not a copy of the page.
    expect(stub).not.toContain("<p>First</p>")
  })

  it("does not rename a page when the page before it is pruned", async () => {
    // Filenames must follow ids, not positions: pruning the first section
    // promotes the second to first without changing what it is called.
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [{ pageId: "pg001", pageNumber: 1, text: "Page one" }]
    const sectioning = (firstPruned: boolean) => ({
      reasoning: "ok",
      sections: [1, 2].map((n) => ({
        sectionId: `pg001_sec00${n}`,
        sectionType: "content",
        nodes: [],
        backgroundColor: "#fff",
        textColor: "#000",
        pageNumber: 1,
        isPruned: n === 1 ? firstPruned : false,
      })),
    })
    const rendering = {
      sections: [0, 1].map((i) => ({
        sectionIndex: i,
        sectionType: "content",
        reasoning: "",
        html: `<p>Body ${i}</p>`,
      })),
    }

    const hrefsFor = async (firstPruned: boolean) => {
      fs.rmSync(path.join(bookDir, "adt"), { recursive: true, force: true })
      const storage = createMockStorage(pages, {
        "web-rendering": { pg001: rendering },
        "page-sectioning": { pg001: sectioning(firstPruned) },
      })
      await packageAdtWeb(storage, {
        bookDir,
        label: "book",
        language: "en",
        outputLanguages: ["en"],
        title: "Book Title",
        webAssetsDir,
      })
      return (
        JSON.parse(
          fs.readFileSync(path.join(bookDir, "adt", "content", "pages.json"), "utf-8"),
        ) as Array<{ section_id: string; href: string }>
      ).map((p) => `${p.section_id}=${p.href}`)
    }

    expect(await hrefsFor(false)).toEqual([
      "pg001_sec001=pg001_sec001.html",
      "pg001_sec002=pg001_sec002.html",
    ])
    // sec002 is now the first page and keeps its own filename.
    expect(await hrefsFor(true)).toEqual(["pg001_sec002=pg001_sec002.html"])
  })

  it("keys videos.json by sectionId, not by reading position", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const videoSrc = path.join(tmpDir, "sl-source.mp4")
    fs.writeFileSync(videoSrc, "fake-video")

    const pages: PageData[] = [{ pageId: "pg001", pageNumber: 1, text: "Page one" }]
    const storage: Storage = {
      ...createMockStorage(pages, {
        "web-rendering": {
          pg001: {
            sections: [0, 1].map((i) => ({
              sectionIndex: i,
              sectionType: "content",
              reasoning: "",
              html: `<p>Body ${i}</p>`,
            })),
          },
        },
        "page-sectioning": {
          pg001: {
            reasoning: "ok",
            sections: [1, 2].map((n) => ({
              sectionId: `pg001_sec00${n}`,
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            })),
          },
        },
      }),
      // Assigned to the *second* page, so a positional key would be "video-2".
      getSignLanguageVideos: () => [
        {
          videoId: "vid-1",
          sectionId: "pg001_sec002",
          originalName: "sl.mp4",
          mimeType: "video/mp4",
          sizeBytes: 10,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
      getSignLanguageVideoPath: () => videoSrc,
    }

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const videosJson = JSON.parse(
      fs.readFileSync(
        path.join(bookDir, "adt", "content", "i18n", "en", "videos.json"),
        "utf-8",
      ),
    ) as Record<string, string>

    expect(videosJson).toEqual({ pg001_sec002: "sl_pg001_sec002.mp4" })
    expect(Object.keys(videosJson).some((k) => k.startsWith("video-"))).toBe(false)
  })

  it("writes pages.json in exactly the resolver's reading order", async () => {
    // The whole point of the shared resolver: packaging and the live preview
    // read the same sequence, so they cannot drift. Anything that changes the
    // resolver and not the packaged manifest (or vice versa) fails here.
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
      { pageId: "pg002", pageNumber: 2, text: "Page two" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "", html: "<p>1a</p>" },
            { sectionIndex: 1, sectionType: "content", reasoning: "", html: "<p>1b</p>" },
          ],
        },
        pg002: {
          sections: [
            { sectionIndex: 0, sectionType: "content", reasoning: "", html: "<p>2a</p>" },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
            // Pruned: present in the book, absent from the output.
            {
              sectionId: "pg001_sec002",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: true,
            },
          ],
        },
        pg002: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg002_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 2,
              isPruned: false,
            },
          ],
        },
      },
      "quiz-generation": {
        book: {
          generatedAt: "2026-01-01T00:00:00.000Z",
          language: "en",
          pagesPerQuiz: 3,
          quizzes: [
            {
              quizId: "qz001",
              quizIndex: 0,
              afterPageId: "pg001",
              pageIds: ["pg001"],
              question: "What is 2+2?",
              options: [
                { text: "3", explanation: "" },
                { text: "4", explanation: "" },
                { text: "5", explanation: "" },
              ],
              answerIndex: 1,
              reasoning: "...",
            },
          ],
        },
      },
    })

    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Book Title",
      webAssetsDir,
    })

    const pagesJson = JSON.parse(
      fs.readFileSync(path.join(bookDir, "adt", "content", "pages.json"), "utf-8"),
    ) as Array<{ section_id: string; href: string }>

    const resolved = resolveReadingOrder(storage)
    expect(pagesJson.map((p) => p.section_id)).toEqual(resolved.items.map((i) => i.id))
    // ...and that sequence is the expected one, so a resolver bug can't make
    // both sides agree on something wrong.
    expect(pagesJson.map((p) => p.section_id)).toEqual([
      "pg001_sec001",
      "qz001",
      "pg002_sec001",
    ])
    // Every emitted page is a real file, named by id except the first.
    expect(pagesJson.map((p) => p.href)).toEqual([
      "pg001_sec001.html",
      "qz001.html",
      "pg002_sec001.html",
    ])
    for (const entry of pagesJson) {
      expect(fs.existsSync(path.join(bookDir, "adt", entry.href))).toBe(true)
    }
  })

  it("invokes apps/adt-runtime/build.config.mjs when only pre-built ESM exists", async () => {
    // Lay out a fake monorepo root so buildJsBundle can resolve
    // <webAssetsDir>/../../apps/adt-runtime/build.config.mjs.
    const monorepoTmp = fs.mkdtempSync(path.join(os.tmpdir(), "adt-pkg-bundle-esm-"))
    const bookDir = path.join(monorepoTmp, "book")
    const webAssetsDir = path.join(monorepoTmp, "assets", "adt")
    const runtimeDir = path.join(monorepoTmp, "apps", "adt-runtime")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(webAssetsDir, { recursive: true })
  fs.mkdirSync(path.join(webAssetsDir, "libs/fontawesome/css"), { recursive: true })
  fs.writeFileSync(path.join(webAssetsDir, "libs/fontawesome/css/all.min.css"), ".icon { display: inline; }")
    fs.mkdirSync(runtimeDir, { recursive: true })

    // Required non-bundle assets
    fs.writeFileSync(path.join(webAssetsDir, "fonts.css"), "body { font-family: serif; }")
    fs.writeFileSync(
      path.join(webAssetsDir, "tailwind_css.css"),
      "@tailwind base;\n",
    )

    // Partial pre-build: only ESM. The IIFE must be produced by invoking the
    // central build script.
    const preBuiltEsm = '/* pre-built ESM marker */\nconsole.log("esm");'
    fs.writeFileSync(path.join(webAssetsDir, "base.bundle.min.js"), preBuiltEsm)

    // Fake build script writes both bundles into the expected location
    fs.writeFileSync(
      path.join(runtimeDir, "build.config.mjs"),
      [
        "import fs from 'node:fs'",
        "import path from 'node:path'",
        "import { fileURLToPath } from 'node:url'",
        "const __dirname = path.dirname(fileURLToPath(import.meta.url))",
        "const outDir = path.resolve(__dirname, '../../assets/adt')",
        "fs.writeFileSync(path.join(outDir, 'base.bundle.min.js'), '__ADT_BUILD_SCRIPT_ESM__')",
        "fs.writeFileSync(path.join(outDir, 'base.bundle.local.js'), '__ADT_BUILD_SCRIPT_IIFE__')",
      ].join("\n"),
    )

    try {
      const storage = createMinimalStorage()
      await packageAdtWeb(storage, {
        bookDir,
        label: "book",
        language: "en",
        outputLanguages: ["en"],
        title: "Test",
        webAssetsDir,
      })

      const assetsDir = path.join(bookDir, "adt", "assets")
      // Build script overwrote the partial ESM and produced the IIFE
      expect(fs.readFileSync(path.join(assetsDir, "base.bundle.min.js"), "utf-8")).toContain(
        "__ADT_BUILD_SCRIPT_ESM__",
      )
      expect(fs.readFileSync(path.join(assetsDir, "base.bundle.local.js"), "utf-8")).toContain(
        "__ADT_BUILD_SCRIPT_IIFE__",
      )
    } finally {
      fs.rmSync(monorepoTmp, { recursive: true, force: true })
    }
  })

  it("invokes apps/adt-runtime/build.config.mjs when only pre-built IIFE exists", async () => {
    const monorepoTmp = fs.mkdtempSync(path.join(os.tmpdir(), "adt-pkg-bundle-iife-"))
    const bookDir = path.join(monorepoTmp, "book")
    const webAssetsDir = path.join(monorepoTmp, "assets", "adt")
    const runtimeDir = path.join(monorepoTmp, "apps", "adt-runtime")
    fs.mkdirSync(bookDir, { recursive: true })
    fs.mkdirSync(webAssetsDir, { recursive: true })
  fs.mkdirSync(path.join(webAssetsDir, "libs/fontawesome/css"), { recursive: true })
  fs.writeFileSync(path.join(webAssetsDir, "libs/fontawesome/css/all.min.css"), ".icon { display: inline; }")
    fs.mkdirSync(runtimeDir, { recursive: true })

    fs.writeFileSync(path.join(webAssetsDir, "fonts.css"), "body { font-family: serif; }")
    fs.writeFileSync(
      path.join(webAssetsDir, "tailwind_css.css"),
      "@tailwind base;\n",
    )

    // Partial pre-build: only IIFE
    const preBuiltIife = '/* pre-built IIFE marker */\nconsole.log("iife");'
    fs.writeFileSync(path.join(webAssetsDir, "base.bundle.local.js"), preBuiltIife)

    fs.writeFileSync(
      path.join(runtimeDir, "build.config.mjs"),
      [
        "import fs from 'node:fs'",
        "import path from 'node:path'",
        "import { fileURLToPath } from 'node:url'",
        "const __dirname = path.dirname(fileURLToPath(import.meta.url))",
        "const outDir = path.resolve(__dirname, '../../assets/adt')",
        "fs.writeFileSync(path.join(outDir, 'base.bundle.min.js'), '__ADT_BUILD_SCRIPT_ESM__')",
        "fs.writeFileSync(path.join(outDir, 'base.bundle.local.js'), '__ADT_BUILD_SCRIPT_IIFE__')",
      ].join("\n"),
    )

    try {
      const storage = createMinimalStorage()
      await packageAdtWeb(storage, {
        bookDir,
        label: "book",
        language: "en",
        outputLanguages: ["en"],
        title: "Test",
        webAssetsDir,
      })

      const assetsDir = path.join(bookDir, "adt", "assets")
      expect(fs.readFileSync(path.join(assetsDir, "base.bundle.min.js"), "utf-8")).toContain(
        "__ADT_BUILD_SCRIPT_ESM__",
      )
      expect(fs.readFileSync(path.join(assetsDir, "base.bundle.local.js"), "utf-8")).toContain(
        "__ADT_BUILD_SCRIPT_IIFE__",
      )
    } finally {
      fs.rmSync(monorepoTmp, { recursive: true, force: true })
    }
  })

  it("copies both bundles without rebuilding when both pre-built files exist", async () => {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    // Both pre-built — override createWebAssets defaults with distinct markers
    const esmContent = '/* pre-built ESM */\nconsole.log("esm");'
    const iifeContent = '/* pre-built IIFE */\nconsole.log("iife");'
    fs.writeFileSync(path.join(webAssetsDir, "base.bundle.min.js"), esmContent)
    fs.writeFileSync(path.join(webAssetsDir, "base.bundle.local.js"), iifeContent)
    // The sourcemap stub from createWebAssets is irrelevant — buildJsBundle
    // does not copy it. Remove it so the assertion below tests the contract
    // (no .map in the output) rather than the fixture.
    fs.rmSync(path.join(webAssetsDir, "base.bundle.min.js.map"), { force: true })

    const storage = createMinimalStorage()
    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Test",
      webAssetsDir,
    })

    const assetsDir = path.join(bookDir, "adt", "assets")

    // Both files are exact copies of pre-built content
    expect(fs.readFileSync(path.join(assetsDir, "base.bundle.min.js"), "utf-8")).toBe(esmContent)
    expect(fs.readFileSync(path.join(assetsDir, "base.bundle.local.js"), "utf-8")).toBe(iifeContent)

    // buildJsBundle does not copy the sourcemap to the per-book output
    expect(fs.existsSync(path.join(assetsDir, "base.bundle.min.js.map"))).toBe(false)
  })
})

describe("buildImageMap", () => {
  it("maps every image format supported by imported ADTs", () => {
    const imagesDir = fs.mkdtempSync(path.join(os.tmpdir(), "image-map-"))
    try {
      for (const file of ["one.png", "two.jpeg", "three.webp", "four.gif", "five.svg", "SIX.JPG"]) {
        fs.writeFileSync(path.join(imagesDir, file), "image")
      }
      expect(Object.fromEntries(buildImageMap(imagesDir))).toEqual({
        one: "one.png",
        two: "two.jpeg",
        three: "three.webp",
        four: "four.gif",
        five: "five.svg",
        SIX: "SIX.JPG",
      })
    } finally {
      fs.rmSync(imagesDir, { recursive: true, force: true })
    }
  })
})

describe("rewriteImageUrls", () => {
  it("resolves portable old-label image URLs locally without changing external URLs", () => {
    const html = '<img src="/api/books/original/images/img1"><img src="https://example.test/api/books/original/images/img1">'
    const preview = rewriteImageUrls(html, "copy", new Map()).html
    expect(preview).toContain('src="/api/books/copy/images/img1"')
    expect(preview).toContain('src="https://example.test/api/books/original/images/img1"')
    const packaged = rewriteImageUrls(html, "copy", new Map([["img1", "image.png"]]))
    expect(packaged.html).toContain('src="images/image.png"')
    expect(packaged.html).toContain('src="https://example.test/api/books/original/images/img1"')
    expect(packaged.referencedImages).toEqual(["img1"])
  })

  it("keeps non-ASCII text and alt/title literal and escapes only what HTML requires (#907)", () => {
    const html = `<p title="Año “x”">Niño á ¿Qué? &amp; &lt;b&gt;</p><img src="/api/books/mybook/images/abc123">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const altText = new Map([["abc123", 'Niño "feliz"']])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap, altText)
    expect(out).toContain('<p title="Año “x”">Niño á ¿Qué? &amp; &lt;b&gt;</p>')
    expect(out).toContain('alt="Niño &quot;feliz&quot;"')
    expect(out).not.toMatch(/&#x/)
  })
  it("rewrites src URL from API path to local images/ path", () => {
    const html = `<img src="/api/books/mybook/images/abc123">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { html: out, referencedImages } = rewriteImageUrls(html, "mybook", imageMap)
    expect(out).toContain('src="images/photo.jpg"')
    // referencedImages contains image IDs (not filenames) — callers use IDs to look up files
    expect(referencedImages).toContain("abc123")
  })

  it("preserves explicit width and height attributes", () => {
    const html = `<img src="/api/books/mybook/images/abc123" width="1200" height="900">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap)
    expect(out).toContain('width="1200"')
    expect(out).toContain('height="900"')
  })

  it("does not inject inline layout styles", () => {
    const html = `<img src="/api/books/mybook/images/abc123">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap)
    expect(out).not.toContain("style=")
  })

  it("leaves a full-bleed background image to its own classes", () => {
    const html = `<img src="/api/books/mybook/images/abc123" class="absolute inset-0 z-0 h-full w-full object-cover">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap)
    expect(out).toContain('src="images/photo.jpg"')
    expect(out).not.toContain("height: auto")
    expect(out).not.toContain("max-width: 100%")
  })

  it("leaves ordinary in-flow image layout to the generated markup and base CSS", () => {
    const html = `<img src="/api/books/mybook/images/abc123" class="rounded-lg shadow">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap)
    expect(out).toContain('class="rounded-lg shadow"')
    expect(out).not.toContain("style=")
  })

  it("preserves existing inline styles without adding layout declarations", () => {
    const html = `<img src="/api/books/mybook/images/abc123" style="border: 1px solid red;">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap)
    expect(out).toContain('style="border: 1px solid red;"')
    expect(out).not.toContain("max-width")
  })

  it("preserves an existing max-width declaration exactly once", () => {
    const html = `<img src="/api/books/mybook/images/abc123" style="max-width: 50%;">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap)
    const matches = (out.match(/max-width/g) ?? []).length
    expect(matches).toBe(1)
  })

  it("does not override fixed or responsive image height utilities", () => {
    const html = `<img src="/api/books/mybook/images/abc123" class="h-48 md:h-64 w-full object-cover">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap)
    expect(out).toContain('class="h-48 md:h-64 w-full object-cover"')
    expect(out).not.toContain("height: auto")
  })

  it("strips legacy section role attributes while rewriting HTML", () => {
    const html = `<div id="content"><section role="article" data-section-type="content"><img src="/api/books/mybook/images/abc123"></section></div>`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap)
    expect(out).not.toContain('role="article"')
    expect(out).toContain('<section data-section-type="content">')
  })


  it("normalizes shared activity_matching semantics while rewriting HTML", () => {
    const html = `<section data-section-type="activity_matching"><div class="activity-item" tabindex="0" data-activity-item="item-1">Word</div><div class="dropzone" tabindex="0" aria-label="Drop here" id="target1"><div id="dropzone-1" role="region" aria-live="polite"></div></div></section>`
    const { html: out } = rewriteImageUrls(html, "mybook", new Map())
    expect(out).toContain('class="activity-item" tabindex="0" data-activity-item="item-1" role="button"')
    expect(out).toContain('class="dropzone" tabindex="0" aria-label="Drop here" id="target1" role="button"')
    expect(out).toContain('id="dropzone-1" aria-live="polite" class="dropzone-slot"')
    expect(out).not.toContain('role="region"')
  })

  it("normalizes shared activity_true_false semantics while rewriting HTML", () => {
    const html = `<section data-section-type="activity_true_false"><label><input type="radio" value="true" aria-label="True" class="sr-only peer"><div class="choice-chip"></div></label><label><input type="radio" value="false" aria-label="False" class="sr-only peer"><div class="choice-chip"></div></label></section>`
    const { html: out } = rewriteImageUrls(html, "mybook", new Map())
    expect(out).not.toContain('aria-label="True"')
    expect(out).not.toContain('aria-label="False"')
    expect(out).toContain('<span class="sr-only" data-generated-a11y-label="true">True</span>')
    expect(out).toContain('<span class="sr-only" data-generated-a11y-label="true">False</span>')
  })

  it("normalizes shared activity_fill_in_a_table semantics while rewriting HTML", () => {
    const html = `<section data-section-type="activity_fill_in_a_table"><table><thead><tr><th data-id="a"></th><th data-id="b">Found it!</th><th data-id="c">Expression</th></tr></thead><tbody><tr><td data-id="d">0</td><td data-id="e"></td><td data-id="f"></td></tr></tbody></table><input type="text" id="field-1" data-activity-item="item-1"></section>`
    const { html: out } = rewriteImageUrls(html, "mybook", new Map())
    expect(out).toContain('<td data-id="a"></td>')
    expect(out).toContain('<th data-id="b" scope="col">Found it!</th>')
    expect(out).toContain('<th data-id="c" scope="col">Expression</th>')
    expect(out).toContain('<th data-id="d" scope="row">0</th>')
    expect(out).toContain('data-activity-item="item-1" aria-label="Answer"')
  })

  it("adds alt text from caption data when missing", () => {
    const html = `<img data-id="abc123" src="/api/books/mybook/images/abc123">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const altMap = new Map([["abc123", "A labeled diagram"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap, altMap)
    expect(out).toContain('alt="A labeled diagram"')
  })

  it.each([undefined, new Map<string, string>(), new Map([["abc123", "  "]])])(
    "clears renderer alt when the caption description is missing or blank (%s)",
    (captions) => {
      const html = '<img data-id="abc123" src="/api/books/mybook/images/abc123" alt="Stale renderer description">'
      const { html: output } = rewriteImageUrls(html, "mybook", new Map([["abc123", "photo.jpg"]]), captions)
      expect(output).toContain('alt=""')
      expect(output).not.toContain("Stale renderer description")
    },
  )

  it("replaces a renderer alt with the caption store's description", () => {
    const html = `<img data-id="abc123" src="/api/books/mybook/images/abc123" alt="Renderer alt">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const altMap = new Map([["abc123", "Caption alt"]])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap, altMap)
    expect(out).toContain('alt="Caption alt"')
    expect(out).not.toContain('alt="Renderer alt"')
  })


  it("writes empty alt text when the shared policy marks an inferred duplicate image as decorative", () => {
    const html = [
      `<img data-id="logo1" src="/api/books/mybook/images/logo1">`,
      `<img data-id="logo2" src="/api/books/mybook/images/logo2">`,
    ].join("")
    const imageMap = new Map([
      ["logo1", "logo1.png"],
      ["logo2", "logo2.png"],
    ])
    const altMap = new Map([
      ["logo1", "UNICEF logo with the words for every child."],
      ["logo2", ""],
    ])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap, altMap)
    expect(out).toContain('data-id="logo1" src="images/logo1.png" alt="UNICEF logo with the words for every child."')
    expect(out).toContain('data-id="logo2" src="images/logo2.png" alt=""')
  })

  it("marks decorative images with empty alt, role and aria-hidden, ignoring any caption", () => {
    const html = `<img data-id="deco1" src="/api/books/mybook/images/deco1">`
    const imageMap = new Map([["deco1", "deco1.png"]])
    const altMap = new Map([["deco1", "A caption that should be ignored"]])
    const decorative = new Set(["deco1"])
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap, altMap, decorative)
    expect(out).toContain('alt=""')
    expect(out).toContain('role="presentation"')
    expect(out).toContain('aria-hidden="true"')
    expect(out).not.toContain("A caption that should be ignored")
  })

  describe("an image whose figcaption already states its description (#495)", () => {
    const imageMap = new Map([["im1", "photo.jpg"]])
    const figure = (caption: string) =>
      `<figure><img data-id="im1" src="/api/books/mybook/images/im1"><figcaption data-id="tx1">${caption}</figcaption></figure>`

    it.each([
      ["the same text", "Figure 2: The water cycle.", "Figure 2: The water cycle."],
      ["case, punctuation and spacing only", "Figure 2 — the  WATER cycle", "figure 2: The water cycle."],
      ["a longer caption that contains it", "Figure 2: The water cycle. Source: UNESCO.", "The water cycle"],
    ])("leaves the alt empty and marks the image: %s", (_case, caption, description) => {
      const { html: out } = rewriteImageUrls(figure(caption), "mybook", imageMap, new Map([["im1", description]]))
      expect(out).toContain('<img data-id="im1" src="images/photo.jpg" alt="" data-alt-in-figcaption="true">')
      // Not decorative: the image stays exposed and is named by its caption.
      expect(out).not.toContain("aria-hidden")
      expect(out).not.toContain('role="presentation"')
    })

    it("keeps a description that says more than the caption", () => {
      const description = "Arrows show water rising from the sea, forming clouds and falling as rain."
      const { html: out } = rewriteImageUrls(figure("Figure 2: The water cycle."), "mybook", imageMap, new Map([["im1", description]]))
      expect(out).toContain(`alt="${description}"`)
      expect(out).not.toContain("data-alt-in-figcaption")
    })

    it("does not match a description that is only part of a caption word", () => {
      const { html: out } = rewriteImageUrls(figure("Waterfalls"), "mybook", imageMap, new Map([["im1", "Water"]]))
      expect(out).toContain('alt="Water"')
    })

    it("ignores caption-like text that is not the image's own figcaption", () => {
      const html = `<img data-id="im1" src="/api/books/mybook/images/im1"><p data-id="tx1">The water cycle</p><figure><figcaption>The water cycle</figcaption></figure>`
      const { html: out } = rewriteImageUrls(html, "mybook", imageMap, new Map([["im1", "The water cycle"]]))
      expect(out).toContain('alt="The water cycle"')
    })

    it("clears a stale marker once the description no longer repeats the caption", () => {
      const html = `<figure><img data-id="im1" src="/api/books/mybook/images/im1" alt="" data-alt-in-figcaption="true"><figcaption>The water cycle</figcaption></figure>`
      const { html: out } = rewriteImageUrls(html, "mybook", imageMap, new Map([["im1", "Rain falling on a hill"]]))
      expect(out).toContain('alt="Rain falling on a hill"')
      expect(out).not.toContain("data-alt-in-figcaption")
    })
  })

  it("leaves the word alt inside other attribute values and scripts untouched (#1109)", () => {
    const html = [
      '<img src="/api/books/mybook/images/abc123" title="press the alt key" aria-label="the alt text">',
      "<script>const tag = '<img alt >'</script>",
    ].join("")
    const { html: out } = rewriteImageUrls(html, "mybook", new Map([["abc123", "photo.jpg"]]))
    expect(out).toBe(
      '<img src="images/photo.jpg" title="press the alt key" aria-label="the alt text" alt="">' +
        "<script>const tag = '<img alt >'</script>",
    )
  })

  it("does not include unreferenced images in referencedImages", () => {
    const html = `<img src="/api/books/mybook/images/unknown">`
    const imageMap = new Map([["abc123", "photo.jpg"]])
    const { referencedImages } = rewriteImageUrls(html, "mybook", imageMap)
    expect(referencedImages).toHaveLength(0)
  })

  it("leaves non-API image srcs unchanged", () => {
    const html = `<img src="https://example.com/photo.jpg">`
    const imageMap = new Map<string, string>()
    const { html: out } = rewriteImageUrls(html, "mybook", imageMap)
    expect(out).toContain('src="https://example.com/photo.jpg"')
  })
})

describe("convertLatexToMathml", () => {
  it("leaves accented prose with an undelimited LaTeX marker as prose around the math", () => {
    const result = convertLatexToMathml("<p>Calcula además también área total: x^2 + 3x</p>")
    expect(result).toContain("Calcula además también área total")
    expect(result).not.toMatch(/^<p><math/)
  })

  it("converts inline $...$ LaTeX to MathML", () => {
    const result = convertLatexToMathml("<p>The equation $x^2$ is simple.</p>")
    expect(result).toContain("<math")
    expect(result).toContain("</math>")
    expect(result).not.toContain("$x^2$")
  })

  it("converts display $$...$$ LaTeX to MathML with display=block", () => {
    const result = convertLatexToMathml('<p>$$\\frac{1}{2}$$</p>')
    expect(result).toContain('display="block"')
    expect(result).toContain("<mfrac>")
  })

  it("converts \\(...\\) inline delimiters", () => {
    const result = convertLatexToMathml("<p>Inline \\(a + b\\) math</p>")
    expect(result).toContain("<math")
    expect(result).not.toContain("\\(a + b\\)")
  })

  it("converts \\[...\\] display delimiters", () => {
    const result = convertLatexToMathml("<p>\\[a + b = c\\]</p>")
    expect(result).toContain('display="block"')
  })

  it("leaves non-math content unchanged", () => {
    const html = "<p>No math here</p>"
    expect(convertLatexToMathml(html)).toBe(html)
  })

  it("leaves invalid LaTeX as-is on parse error", () => {
    const html = "<p>$\\invalid{$</p>"
    const result = convertLatexToMathml(html)
    // Should either convert or leave as-is, not throw
    expect(result).toContain("<p>")
  })

  it("handles multiple math expressions in one string", () => {
    const result = convertLatexToMathml("<p>$a$ and $b$</p>")
    const mathCount = (result.match(/<math/g) ?? []).length
    expect(mathCount).toBe(2)
  })

  it("leaves a custom activity's inline <script> byte-identical", () => {
    // A grading script's regex literals (\( … \)) and template literals ($…$)
    // look exactly like delimited LaTeX. Rewriting them into MathML would turn
    // the script into a SyntaxError in the packaged book.
    const script =
      "<script>const re = /\\(([^)]+)\\)/; const msg = `${correct}/${total} right`;</script>"
    const result = convertLatexToMathml(`<section><p>Sort them</p>${script}</section>`)
    expect(result).toContain(script)
    expect(result).not.toContain("<math")
  })

  it("still converts math outside a script in the same section", () => {
    const script = "<script>const re = /\\(x\\)/;</script>"
    const result = convertLatexToMathml(`<section><p>The value $x^2$ here</p>${script}</section>`)
    expect(result).toContain("<math")
    expect(result).toContain(script)
  })
})

describe("containsMathContent", () => {
  it("ignores $ and \\( that only appear inside an inline script", () => {
    const html =
      "<section><p>Sort the animals</p>" +
      "<script>const msg = `${n}/${total}`; const re = /\\(a\\)/;</script></section>"
    expect(containsMathContent(html)).toBe(false)
  })

  it("ignores LaTeX-looking commands inside a <style> block", () => {
    const html = "<section><p>Plain text</p><style>.x{content:'\\\\frac{1}{2}'}</style></section>"
    expect(containsMathContent(html)).toBe(false)
  })

  it("still detects math in markup alongside a script", () => {
    const html =
      "<section><p>The value $x^2$ here</p><script>const a = 1;</script></section>"
    expect(containsMathContent(html)).toBe(true)
  })

  it("still detects undelimited LaTeX in markup", () => {
    expect(containsMathContent('<p data-id="t1">6\\ \\text{cubos}</p>')).toBe(true)
  })

  it("converts undelimited LaTeX with \\text{} in text nodes", () => {
    const html = '<p data-id="tx001">V_{\\text{empilhamento I}} = 6\\ \\text{cubos}</p>'
    const result = convertLatexToMathml(html)
    expect(result).toContain("<math")
    expect(result).not.toContain("\\text{")
  })

  it("converts undelimited LaTeX with \\hat{} and ^\\circ", () => {
    const html = '<p data-id="tx001">m(A\\hat{O}B) + m(B\\hat{O}C) = 37^\\circ + 53^\\circ = 90^\\circ</p>'
    const result = convertLatexToMathml(html)
    expect(result).toContain("<math")
    expect(result).not.toContain("\\hat{")
  })

  it("does not modify text nodes without LaTeX", () => {
    const html = "<p>Just plain text here</p>"
    expect(convertLatexToMathml(html)).toBe(html)
  })

  // Regression: UNDELIMITED_LATEX_RE anchors its alternation immediately after
  // the backslash, so a shorter alternative listed first shadows every longer
  // one sharing its suffix — `frac` cannot match the `d` in `\dfrac`. Both
  // variants below rendered as literal LaTeX on the page before the fix.
  it("converts undelimited \\dfrac (not shadowed by the \\frac alternative)", () => {
    const html = '<p data-id="tx001">\\dfrac{2}{5} + \\dfrac{3}{9}</p>'
    const result = convertLatexToMathml(html)
    expect(result).toContain("<math")
    expect(result).toContain("<mfrac>")
    expect(result).not.toContain("\\dfrac")
  })

  it("converts undelimited \\tfrac (not shadowed by the \\frac alternative)", () => {
    const html = '<p data-id="tx001">\\tfrac{1}{2}</p>'
    const result = convertLatexToMathml(html)
    expect(result).toContain("<math")
    expect(result).toContain("<mfrac>")
    expect(result).not.toContain("\\tfrac")
  })

  // Regression: the delimited pass used to run over the raw HTML string, so a
  // `$…$` pair inside a tag attribute (activity inputs echoing the expression
  // in aria-label) was replaced with MathML. For parenthesized expressions the
  // MathML carries quoted attributes (`fence="true"`), whose first embedded
  // quote truncated the attribute value and split the tag open — the input
  // vanished and its attribute tail rendered as page text.
  it("never converts LaTeX inside tag attributes", () => {
    const input =
      '<input type="text" aria-label="c. $5(2x)$" class="mt-4 w-full rounded border border-gray-300 bg-white p-2">'
    const html = `<p data-id="tx001">c. $5(2x)$</p>${input}`
    const result = convertLatexToMathml(html)
    expect(result).toContain(input)
    expect(result).toContain("<math")
    expect(result).not.toContain("$5(2x)$</p>")
  })

  it("converts delimited math in text nodes on both sides of a tag boundary", () => {
    const result = convertLatexToMathml("<p>$a + b$</p><p>$c + d$</p>")
    const mathCount = (result.match(/<math/g) ?? []).length
    expect(mathCount).toBe(2)
  })

  // Regression: `\begin{` is listed in MATH_INDICATORS, which only decides
  // whether the converter runs at all. The converter's own gate never listed
  // it, so columnar sums and long division were detected as "this page has
  // maths" and then left unconverted.
  it("converts a bare \\begin{array} block (columnar arithmetic)", () => {
    const html = '<p data-id="tx002">\\begin{array}{r} 24 \\\\ + 18 \\\\ \\hline 42 \\end{array}</p>'
    const result = convertLatexToMathml(html)
    expect(result).toContain("<math")
    expect(result).toContain("<mtable")
    expect(result).not.toContain("\\begin{array}")
  })
})

describe("convertLatexString", () => {
  it("converts undelimited LaTeX in plain text (text catalog entry)", () => {
    const text = "\\left(2\\frac{3}{4}x + 9\\right) + \\left(2\\frac{3}{4}x + 9\\right)"
    const result = convertLatexString(text)
    expect(result).toContain("<math")
    expect(result).not.toContain("\\frac")
    expect(result).not.toContain("\\left")
  })

  it("converts delimited LaTeX in plain text", () => {
    const result = convertLatexString("The area is $\\pi r^2$")
    expect(result).toContain("<math")
    expect(result).not.toContain("$\\pi")
  })

  it("leaves plain text without LaTeX unchanged", () => {
    const text = "Just a normal sentence."
    expect(convertLatexString(text)).toBe(text)
  })

  it("converts LaTeX with \\hat and ^\\circ", () => {
    const text = "m(A\\hat{O}B) = 37^\\circ"
    const result = convertLatexString(text)
    expect(result).toContain("<math")
    expect(result).not.toContain("\\hat{")
  })

  it("does not convert mixed prose with embedded math as a single expression", () => {
    const text = "the molecular structure space M = (X, V), where X ∈ ℝ^{N×3} denotes atomic coordinates"
    const result = convertLatexString(text)
    // Should NOT be wrapped in a single <math> tag — it's prose, not a formula
    expect(result).not.toMatch(/^<math/)
    // The original text should be largely preserved
    expect(result).toContain("molecular structure space")
  })
})

describe("convertLatexToMathml (HTML)", () => {
  it("does not convert mixed prose text nodes as math", () => {
    const html = '<p data-id="tx001">the retrieval-augmented diffusion process where X ∈ ℝ^{N×3} denotes atomic coordinates</p>'
    const result = convertLatexToMathml(html)
    // Should preserve the prose — not wrap in <math>
    expect(result).toContain("retrieval-augmented diffusion")
    expect(result).not.toMatch(/>.*<math.*retrieval/)
  })

  it("still converts pure math text nodes", () => {
    const html = '<p data-id="tx001">V_{\\text{empilhamento I}} = 6\\ \\text{cubos}</p>'
    const result = convertLatexToMathml(html)
    expect(result).toContain("<math")
  })

  it("does not convert snake_case identifiers in prose as math", () => {
    const html = '<p>Set the variable_name to the desired value and review snake_case style.</p>'
    const result = convertLatexToMathml(html)
    expect(result).toBe(html)
    expect(result).not.toContain("<math")
  })

  it("does not mangle snake_case words embedded in math-containing prose", () => {
    const html = '<p>Please configure the variable_name setting before running any experiments where X_i represents each independent measurement taken during the trial.</p>'
    const result = convertLatexToMathml(html)
    // snake_case word must be preserved verbatim
    expect(result).toContain("variable_name")
    // X_i should be converted to math
    expect(result).toContain("<math")
  })
})

describe("nestTocEntries", () => {
  it("keeps level-less entries flat", () => {
    const result = nestTocEntries([
      { href: "a.html", title: "A" },
      { href: "b.html", title: "B" },
    ])
    expect(result).toEqual([
      { href: "a.html", title: "A" },
      { href: "b.html", title: "B" },
    ])
  })

  it("nests deeper levels under the preceding entry", () => {
    const result = nestTocEntries([
      { href: "ch1.html", title: "Chapter 1", level: 1 },
      { href: "ch1-1.html", title: "Section 1.1", level: 2 },
      { href: "ch1-2.html", title: "Section 1.2", level: 2 },
      { href: "ch2.html", title: "Chapter 2", level: 1 },
    ])
    expect(result).toEqual([
      {
        href: "ch1.html",
        title: "Chapter 1",
        children: [
          { href: "ch1-1.html", title: "Section 1.1" },
          { href: "ch1-2.html", title: "Section 1.2" },
        ],
      },
      { href: "ch2.html", title: "Chapter 2" },
    ])
  })
})

describe("injectActivitiesBundle", () => {
  let tmp: string

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inject-activities-"))
  })
  afterEach(() => {
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  it("injects the bundle only into pages with an activity section", () => {
    const activityHtml = `<html><body><section data-section-type="activity_quiz"></section></body></html>`
    const plainHtml = `<html><body><p>No activity here</p></body></html>`
    fs.writeFileSync(path.join(tmp, "quiz.html"), activityHtml)
    fs.writeFileSync(path.join(tmp, "plain.html"), plainHtml)

    injectActivitiesBundle(tmp)

    const quiz = fs.readFileSync(path.join(tmp, "quiz.html"), "utf-8")
    const plain = fs.readFileSync(path.join(tmp, "plain.html"), "utf-8")
    expect(quiz).toContain("./assets/activities.bundle.local.js")
    expect(plain).not.toContain("activities.bundle.local.js")
  })

  it("injects the bundle into mixed-content pages with inline word-bank controls", () => {
    const html = `<html><body><section data-section-type="text_and_images"><button data-word-bank-chip="I">I</button><input data-word-bank-target="true"></section></body></html>`
    fs.writeFileSync(path.join(tmp, "word-bank.html"), html)

    injectActivitiesBundle(tmp)

    expect(fs.readFileSync(path.join(tmp, "word-bank.html"), "utf-8")).toContain(
      "./assets/activities.bundle.local.js",
    )
  })

  it("does not double-inject", () => {
    const html = `<html><body><section data-section-type="activity_sorting"></section></body></html>`
    fs.writeFileSync(path.join(tmp, "a.html"), html)
    injectActivitiesBundle(tmp)
    injectActivitiesBundle(tmp)
    const out = fs.readFileSync(path.join(tmp, "a.html"), "utf-8")
    expect(out.match(/activities\.bundle\.local\.js/g)).toHaveLength(1)
  })
})

describe("pageNeedsActivitiesBundle", () => {
  it("recognizes dedicated activities and complete inline word banks", () => {
    expect(pageNeedsActivitiesBundle('<section data-section-type="activity_quiz">')).toBe(true)
    expect(
      pageNeedsActivitiesBundle('<button data-word-bank-chip="I"><input data-word-bank-target>'),
    ).toBe(true)
  })

  it("does not activate for incomplete word-bank markup", () => {
    expect(pageNeedsActivitiesBundle('<button data-word-bank-chip="I">')).toBe(false)
  })
})

describe("injectWebpubStyles", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "inject-styles-"))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function writePage(): string {
    const p = path.join(tmpDir, "index.html")
    fs.writeFileSync(p, "<html><head><title>t</title></head><body>x</body></html>")
    return p
  }

  it("splices extraCss into the injected <style> block, before </style>", () => {
    const p = writePage()
    injectWebpubStyles(tmpDir, { fixedLayout: true, extraCss: ".glossref { color: red }" })
    const html = fs.readFileSync(p, "utf-8")
    expect(html).toContain(".glossref { color: red }")
    // Inside the single injected style block, not after it.
    const styleClose = html.indexOf("</style>")
    expect(html.indexOf(".glossref")).toBeLessThan(styleClose)
    expect(html.indexOf(".glossref")).toBeGreaterThan(html.indexOf("<style>"))
  })

  it("omits extraCss when not provided", () => {
    const p = writePage()
    injectWebpubStyles(tmpDir, { fixedLayout: true })
    expect(fs.readFileSync(p, "utf-8")).not.toContain(".glossref")
  })

  it("neutralizes the fixed-layout fit only when asked (EPUB), not for WebPub", () => {
    const p = writePage()
    injectWebpubStyles(tmpDir, { fixedLayout: true })
    // WebPub keeps the browser fit script active.
    expect(fs.readFileSync(p, "utf-8")).not.toContain("transform: none")

    const p2 = writePage()
    injectWebpubStyles(tmpDir, { fixedLayout: true, neutralizeFixedLayoutFit: true })
    expect(fs.readFileSync(p2, "utf-8")).toContain("transform: none")
  })
})

describe("packageWebpub", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "package-webpub-"))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  async function buildAdtFirst(
    bookDir: string,
    webAssetsDir: string,
    storage: Storage,
    title = "Test Book",
  ) {
    await packageAdtWeb(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title,
      webAssetsDir,
    })
  }

  function setupBook(html = "<div>First page</div>") {
    const bookDir = path.join(tmpDir, "book")
    const webAssetsDir = path.join(tmpDir, "assets-web")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const pages: PageData[] = [
      { pageId: "pg001", pageNumber: 1, text: "Page one" },
    ]

    const storage = createMockStorage(pages, {
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "content",
              reasoning: "ok",
              html,
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "ok",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "content",
              nodes: [],
              backgroundColor: "#fff",
              textColor: "#000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
      metadata: {
        book: {
          title: "Test Book",
          authors: ["Author"],
          publisher: "Publisher",
          language_code: "en",
        },
      },
    })

    return { bookDir, webAssetsDir, storage }
  }

  it("names a missing page document and retains the prior package", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage, "Prior book")
    const prior = fs.readFileSync(path.join(bookDir, "adt/index.html"))
    let document = ""
    const promise = packageAdtWeb(storage, {
      bookDir, webAssetsDir, label: "book", language: "en", outputLanguages: ["en"], title: "Damaged book",
      preparePublication: async stagingRoot => {
        const staged = path.join(stagingRoot, "adt")
        document = JSON.parse(fs.readFileSync(path.join(staged, "content/pages.json"), "utf8"))[0].href
        fs.unlinkSync(path.join(staged, document))
      },
    })
    await expect(promise).rejects.toMatchObject({ code: "PACKAGE_FILES_INCOMPLETE" })
    const error = await promise.catch(error => error as Error)
    expect(error.message).toBe(`PACKAGE_FILES_INCOMPLETE: ${JSON.stringify({ document, member: document })}`)
    expect(error.message).not.toContain(bookDir)
    expect(fs.readFileSync(path.join(bookDir, "adt/index.html"))).toEqual(prior)
  })

  it.each([
    ["image", '<img src="images/missing.png">', "images/missing.png"],
    ["root-absolute image", '<img src="/api/books/book/images/pg001_im009">', "/api/books/book/images/pg001_im009"],
    ["stylesheet", '<link rel="stylesheet" href="assets/missing.css">', "assets/missing.css"],
    ["background image", '<p style="background-image: url(images/missing-bg.png)">Text</p>', "images/missing-bg.png"],
  ])("builds the package and reports a missing %s in book content instead of refusing", async (_kind, markup, reference) => {
    const { bookDir, webAssetsDir, storage } = setupBook(`<div>First page${markup}</div>`)
    const result = await packageAdtWeb(storage, {
      bookDir, webAssetsDir, label: "book", language: "en", outputLanguages: ["en"], title: "Book with a gap",
    })
    // The page is published as written; only that resource is absent.
    expect(result.warnings).toContainEqual({ kind: "missing-asset", pageId: "pg001", document: "pg001_sec001.html", reference })
    expect(fs.readFileSync(path.join(bookDir, "adt/pg001_sec001.html"), "utf8")).toContain("First page")
    expect(JSON.parse(fs.readFileSync(path.join(bookDir, "adt/content/pages.json"), "utf8"))).toEqual([expect.objectContaining({ href: "pg001_sec001.html" })])
  })

  it("cancellation at package publication retains the previous bundle and removes only its staging", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage, "Prior book")
    const prior = fs.readFileSync(path.join(bookDir, "adt/index.html"))
    const abort = new AbortController()
    let committed = false
    await expect(packageAdtWeb(storage, {
      bookDir, webAssetsDir, label: "book", language: "en", outputLanguages: ["en"], title: "Cancelled book", signal: abort.signal,
      preparePublication: async () => { abort.abort(); return () => { committed = true } },
    })).rejects.toThrow()
    expect(committed).toBe(false)
    expect(fs.readFileSync(path.join(bookDir, "adt/index.html"))).toEqual(prior)
    expect(fs.readdirSync(path.join(bookDir, ".adt-package-work")).filter(name => name.startsWith("build-"))).toEqual([])
  })

  it("disables showNavigationControls and showTutorial in config", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Test Book",
      webAssetsDir,
    })

    const config = JSON.parse(
      fs.readFileSync(path.join(bookDir, "webpub", "assets", "config.json"), "utf-8"),
    )
    expect(config.features.showNavigationControls).toBe(false)
    expect(config.features.showTutorial).toBe(false)
  })

  it("drops SCORM/non-reader files and omits them from manifest resources", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    // packageAdtWeb emits imsmanifest.xml; add stray AI instruction files too.
    fs.writeFileSync(path.join(bookDir, "adt", "AGENTS.md"), "stray")
    fs.writeFileSync(path.join(bookDir, "adt", "CLAUDE.md"), "stray")
    expect(fs.existsSync(path.join(bookDir, "adt", "imsmanifest.xml"))).toBe(true)

    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Test Book",
      webAssetsDir,
    })

    expect(fs.existsSync(path.join(bookDir, "webpub", "imsmanifest.xml"))).toBe(false)
    expect(fs.existsSync(path.join(bookDir, "webpub", "AGENTS.md"))).toBe(false)
    expect(fs.existsSync(path.join(bookDir, "webpub", "CLAUDE.md"))).toBe(false)
    const manifest = JSON.parse(
      fs.readFileSync(path.join(bookDir, "webpub", "manifest.json"), "utf-8"),
    )
    const hrefs = manifest.resources.map((r: { href: string }) => r.href)
    expect(hrefs).not.toContain("imsmanifest.xml")
    expect(hrefs).not.toContain("AGENTS.md")
    expect(hrefs).not.toContain("CLAUDE.md")
  })

  it("labels resources by MIME type and excludes reading-order docs", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    // A font that would otherwise fall through to application/octet-stream.
    const fontDir = path.join(bookDir, "adt", "assets", "fonts")
    fs.mkdirSync(fontDir, { recursive: true })
    fs.writeFileSync(path.join(fontDir, "book.woff2"), "font")

    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Test Book",
      webAssetsDir,
    })

    const manifest = JSON.parse(
      fs.readFileSync(path.join(bookDir, "webpub", "manifest.json"), "utf-8"),
    )
    const font = manifest.resources.find((r: { href: string }) => r.href.endsWith("book.woff2"))
    expect(font?.type).toBe("font/woff2")
    // Reading-order documents must not be duplicated into resources.
    const resourceHrefs = manifest.resources.map((r: { href: string }) => r.href)
    const readingOrderHrefs = manifest.readingOrder.map((r: { href: string }) => r.href)
    expect(readingOrderHrefs).toContain("pg001_sec001.html")
    for (const href of readingOrderHrefs) {
      expect(resourceHrefs).not.toContain(href)
    }
  })

  it("injects CSS overrides into HTML pages", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Test Book",
      webAssetsDir,
    })

    const html = readFirstPage(path.join(bookDir, "webpub"))
    expect(html).toContain("columns: auto !important")
    expect(html).toContain("flex-direction: column !important")
    expect(html).toContain("max-width: 100% !important")
    expect(html).toContain("@media (max-width: 1023px)")
    const forcedColumn = html.slice(html.indexOf("@media (max-width: 1023px)"))
    expect(forcedColumn).toContain("flex-direction: column !important")
    // The glossref affordance is EPUB-only; webpub must not carry it.
    expect(html).not.toContain(".glossref")
  })

  it("writes a valid webpub manifest with scrolled presentation", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "My Test Book",
      webAssetsDir,
    })

    const manifest = JSON.parse(
      fs.readFileSync(path.join(bookDir, "webpub", "manifest.json"), "utf-8"),
    )
    expect(manifest["@context"]).toBe("https://readium.org/webpub-manifest/context.jsonld")
    expect(manifest.metadata.title).toBe("My Test Book")
    expect(manifest.metadata.language).toEqual(["en"])
    expect(manifest.metadata.conformsTo).toContain("https://readium.org/webpub-manifest/profiles/epub")
    expect(manifest.metadata.presentation.overflow).toBe("scrolled")
    expect(manifest.metadata.presentation.spread).toBe("none")
    expect(manifest.metadata.author).toBe("Author")
    expect(manifest.metadata.publisher).toBe("Publisher")
    expect(manifest.readingOrder).toHaveLength(1)
    expect(manifest.readingOrder[0].type).toBe("text/html")
    expect(manifest.readingOrder[0].href).toBe("pg001_sec001.html")
    expect(manifest.links[0]).toEqual({
      rel: "self",
      href: "manifest.json",
      type: "application/webpub+json",
    })
    expect(manifest.resources.length).toBeGreaterThan(0)
  })

  it("declares fixed layout in the manifest for fixed-layout books", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "My Test Book",
      webAssetsDir,
      fixedLayout: true,
    })

    const manifest = JSON.parse(
      fs.readFileSync(path.join(bookDir, "webpub", "manifest.json"), "utf-8"),
    )
    expect(manifest.metadata.layout).toBe("fixed")
    expect(manifest.metadata.conformsTo).toContain("https://readium.org/webpub-manifest/profiles/epub")
    // No deprecated presentation.layout — conformsTo makes readers honor metadata.layout.
    expect(manifest.metadata.presentation.layout).toBeUndefined()
    expect(manifest.metadata.presentation.fit).toBe("contain")
    expect(manifest.metadata.presentation.spread).toBe("none")
    expect(manifest.metadata.presentation.overflow).toBeUndefined()
  })

  it("emits pageList and landmarks navigation collections", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Test Book",
      webAssetsDir,
    })

    const manifest = JSON.parse(
      fs.readFileSync(path.join(bookDir, "webpub", "manifest.json"), "utf-8"),
    )
    expect(manifest.pageList).toEqual([{ href: "pg001_sec001.html", title: "1" }])
    expect(manifest.landmarks).toContainEqual({ rel: "bodymatter", href: "pg001_sec001.html" })
  })

  it("emits schema.org accessibility metadata derived from features", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Test Book",
      webAssetsDir,
    })

    const manifest = JSON.parse(
      fs.readFileSync(path.join(bookDir, "webpub", "manifest.json"), "utf-8"),
    )
    const a11y = manifest.metadata.accessibility
    expect(a11y.accessMode).toEqual(expect.arrayContaining(["textual", "visual"]))
    expect(a11y.feature).toContain("readingOrder")
    expect(a11y.hazard).toEqual(["none"])
    expect(typeof a11y.summary).toBe("string")
  })

  it("exposes the language list and keeps the manifest standards-clean", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Test Book",
      webAssetsDir,
    })

    const manifest = JSON.parse(
      fs.readFileSync(path.join(bookDir, "webpub", "manifest.json"), "utf-8"),
    )
    // Languages listed in the standard metadata.language array.
    expect(manifest.metadata.language).toEqual(["en"])
    // No proprietary feature block — ADT-only features live in config.json.
    expect(manifest.metadata["https://adt.unicef.org/schema#features"]).toBeUndefined()
    // Image captions are on by default → standard alternativeText feature.
    expect(manifest.metadata.accessibility.feature).toContain("alternativeText")
  })

  it("strips the embedded runtime but keeps the feature data contract", async () => {
    const { bookDir, webAssetsDir, storage } = setupBook()
    await buildAdtFirst(bookDir, webAssetsDir, storage)
    packageWebpub(storage, {
      bookDir,
      label: "book",
      language: "en",
      outputLanguages: ["en"],
      title: "Test Book",
      webAssetsDir,
    })

    const webpubDir = path.join(bookDir, "webpub")
    const assetsDir = path.join(webpubDir, "assets")

    for (const name of [
      "base.bundle.min.js",
      "base.bundle.local.js",
      "offline-preloader.js",
      "scorm.js",
    ]) {
      expect(fs.existsSync(path.join(assetsDir, name))).toBe(false)
    }

    const html = readFirstPage(webpubDir)
    expect(html).not.toContain("base.bundle")
    expect(html).not.toContain("offline-preloader.js")
    expect(html).not.toContain("scorm.js")

    expect(fs.existsSync(path.join(assetsDir, "config.json"))).toBe(true)
    expect(fs.existsSync(path.join(webpubDir, "content", "pages.json"))).toBe(true)
  })

  it("throws when ADT package has not been built", () => {
    const bookDir = path.join(tmpDir, "book")
    fs.mkdirSync(bookDir, { recursive: true })
    const storage = createMockStorage([], {})

    expect(() =>
      packageWebpub(storage, {
        bookDir,
        label: "book",
        language: "en",
        outputLanguages: ["en"],
        title: "Test",
        webAssetsDir: tmpDir,
      })
    ).toThrow("ADT package not found")
  })

  it("changes the packaging hash when a web asset changes without changing size", () => {
    const bookDir = path.join(tmpDir, "hash-book")
    const webAssetsDir = path.join(tmpDir, "hash-assets")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const assetPath = path.join(webAssetsDir, "base.js")
    fs.writeFileSync(assetPath, 'console.log("alpha")\n')
    fs.utimesSync(assetPath, new Date("2026-01-01T00:00:00.000Z"), new Date("2026-01-01T00:00:00.000Z"))

    const storage = createMockStorage([], {})
    const baseOptions = {
      storage,
      bookDir,
      label: "hash-book",
      language: "en",
      outputLanguages: ["en"],
      title: "Hash Book",
      webAssetsDir,
      config: {},
    }

    const firstHash = computePackagingInputHash(baseOptions)

    fs.writeFileSync(assetPath, 'console.log("omega")\n')
    fs.utimesSync(assetPath, new Date("2026-01-02T00:00:00.000Z"), new Date("2026-01-02T00:00:00.000Z"))

    const secondHash = computePackagingInputHash(baseOptions)

    expect('console.log("alpha")\n'.length).toBe('console.log("omega")\n'.length)
    expect(firstHash).not.toBe(secondHash)
  })

  // R2 / SPEC-0001 B3 + AC-26, over real SQLite records: package identity is
  // reader content. Only accepted cache, recipe evidence and the exact
  // Storyboard source receipt tuple are bookkeeping.
  it("R2: ignores Storyboard reuse bookkeeping while every reader-consumed or malformed change invalidates", () => {
    const bookDir = path.join(tmpDir, "r2-book")
    const webAssetsDir = path.join(tmpDir, "r2-assets")
    createWebAssets(webAssetsDir)
    const storage = createBookStorage("r2-book", tmpDir)
    try {
      storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Text", images: [],
        pageImage: { imageId: "p1_page", pageId: "p1", buffer: Buffer.from("pixels"), hash: "pixels", width: 100, height: 100, format: "png" } })
      storage.putNodeData("page-sectioning", "p1", { reasoning: "", sections: [{ sectionId: "p1_sec001", sectionType: "activity_multiple_choice",
        backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [{ nodeId: "p1_t1", role: "text", text: "Text", isPruned: false }] }] })
      const generated = WebRenderingOutput.parse({ source: "ai", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "activity_multiple_choice",
        reasoning: "model reasoning", activityReasoning: "answer reasoning", activityAnswers: { choice: "a" },
        html: '<section data-section-id="p1_sec001"><p data-id="p1_t1">Text</p><script>window.score = 1</script></section>' }] })
      storage.putNodeData("web-rendering", "p1", generated)
      const hash = () => computePackagingInputHash({ storage, bookDir, label: "r2-book", language: "en", outputLanguages: ["en"], title: "R2", webAssetsDir, config: {} })
      const receiptKey = (version: number) => JSON.stringify(["web-rendering", "p1", version])
      const base = hash()

      // First and changed accepted evidence/cache rows plus equal-content receipts.
      const cacheKey = "e".repeat(64)
      storage.putNodeData(ACCEPTED_LLM_CACHE_NODE, cacheKey, AcceptedLLMCacheEntry.parse({ version: 1, operationId: randomUUID(), state: "accepted", value: { reasoning: "r", content: "<p>x</p>" } }))
      storage.putNodeData(ACCEPTED_LLM_CACHE_NODE, cacheKey, AcceptedLLMCacheEntry.parse({ version: 1, operationId: randomUUID(), state: "superseded" }))
      for (const recipe of ["b", "f"]) storage.putNodeData(STORYBOARD_GENERATION_EVIDENCE_NODE, JSON.stringify(["p1", 1]), StoryboardGenerationEvidence.parse({
        version: 1, pageId: "p1", renderingVersion: 1, freshSections: [], page: { recipe: recipe.repeat(64), output: storyboardOutputSignature(generated) } }))
      publishStoryboardSource(storage, "p1", captureStoryboardSource(storage, "p1"))
      storage.putNodeData("source-generation-state", receiptKey(1), StoryboardSourceState.parse({ version: 1, sections: [{ sectionId: "p1_sec001", layout: "reflowable", signature: "d".repeat(64) }] }))
      expect(hash()).toBe(base)
      // Honest generated→manual version with identical reader content; diagnostics only.
      storage.putNodeData("web-rendering", "p1", { ...generated, source: "manual" })
      storage.putNodeData("web-rendering", "p1", { ...generated, sections: [{ ...generated.sections[0], reasoning: "edited", activityReasoning: "edited" }] })
      expect(hash()).toBe(base)

      const invalidates = (label: string, mutate: () => void) => {
        const before = hash()
        mutate()
        expect(hash(), label).not.toBe(before)
      }
      const withSection = (patch: Partial<WebRenderingOutput["sections"][number]>) => () =>
        storage.putNodeData("web-rendering", "p1", { ...generated, sections: [{ ...generated.sections[0], ...patch }] })
      invalidates("answers", withSection({ activityAnswers: { choice: "b" } }))
      invalidates("script", withSection({ html: generated.sections[0].html.replace("score = 1", "score = 2") }))
      invalidates("section type", withSection({ sectionType: "text" }))
      invalidates("section identity", withSection({ sectionId: "p1_sec002" }))
      invalidates("order", withSection({ sectionIndex: 1 }))
      storage.putNodeData("web-rendering", "p1", generated)
      invalidates("schema-malformed selected rendering", () => storage.putNodeData("web-rendering", "p1", { sections: "damaged" }))
      invalidates("another malformed version", () => storage.putNodeData("web-rendering", "p1", { sections: "damaged" }))
      storage.putNodeData("web-rendering", "p1", generated)
      invalidates("source tree", () => storage.putNodeData("page-sectioning", "p1", { reasoning: "", sections: [] }))
      invalidates("other source generator state", () => storage.putNodeData("source-generation-state", "quiz-generation", { version: 1, needsUpdate: true, policy: {} }))
      for (const itemId of [JSON.stringify(["web-rendering", "p1", 0]), JSON.stringify(["web-rendering", "p1", 1, 1]), JSON.stringify(["toc-generation", "p1", 1]), "[\"web-rendering\",\"p1\",1"]) {
        invalidates(itemId, () => storage.putNodeData("source-generation-state", itemId, { version: 1, sections: [] }))
      }
      invalidates("unrelated node", () => storage.putNodeData("glossary", "book", { items: [] }))
    } finally { storage.close() }
  })

  it("changes the packaging hash when node data changes without changing versions", () => {
    const bookDir = path.join(tmpDir, "hash-book-data")
    const webAssetsDir = path.join(tmpDir, "hash-assets-data")
    fs.mkdirSync(bookDir, { recursive: true })
    createWebAssets(webAssetsDir)

    const nodeData = {
      "easy-read": {
        book: {
          blocks: [
            {
              entries: [
                { easyReadId: "tx001_easy_read", text: "Easy Read text one" },
              ],
            },
          ],
        },
      },
    }
    const storage = createMockStorage([], nodeData)
    const baseOptions = {
      storage,
      bookDir,
      label: "hash-book-data",
      language: "en",
      outputLanguages: ["en"],
      title: "Hash Book",
      webAssetsDir,
      config: {},
    }

    const firstHash = computePackagingInputHash(baseOptions)
    nodeData["easy-read"].book = {
      blocks: [
        {
          entries: [
            { easyReadId: "tx001_easy_read", text: "Easy Read text two" },
          ],
        },
      ],
    }
    const secondHash = computePackagingInputHash(baseOptions)

    expect(firstHash).not.toBe(secondHash)
  })
})
