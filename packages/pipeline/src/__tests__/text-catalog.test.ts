import { describe, expect, it } from "vitest"
import type { Storage, PageData } from "@adt/storage"
import {
  buildTextCatalog,
  extractTextCatalogEntriesFromHtml,
  exportedActivityCatalogIds,
} from "../text-catalog.js"
import { collectElementAudioTextIds } from "../element-audio-ids.js"

function createMockStorage(
  nodeData: Record<string, Record<string, unknown>>,
  withOwners = true,
): Storage {
  // These fixtures are paired source/render publications, not identityless legacy imports.
  for (const [pageId, value] of Object.entries(nodeData["web-rendering"] ?? {})) {
    const rendering = value as { sections: Array<{ sectionIndex: number; sectionId?: string; sectionType: string }> }
    if (withOwners && !nodeData["fixed-layout-sectioning"]?.[pageId] && !nodeData["page-sectioning"]?.[pageId]) {
      nodeData["page-sectioning"] ??= {}
      nodeData["page-sectioning"][pageId] = { reasoning: "Paired test fixture", sections: rendering.sections.map((entry, index) => ({
        sectionId: entry.sectionId ?? `${pageId}_fixture_${index}`, sectionType: entry.sectionType,
        nodes: [], backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false,
      })) }
    }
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
    getNodeItemIds: (node: string) => Object.keys(nodeData[node] ?? {}),
    getImageMeta: () => null,
    getPages: () => [],
    getPageImageBase64: () => "",
    getImageBase64: () => "",
    getPageImages: () => [],
    putNodeData: () => 1,
    clearExtractedData: () => {},
    putExtractedPage: () => {},
    appendLlmLog: () => {},
    getSignLanguageVideos: () => [],
    getSignLanguageVideoPath: () => null,
    close: () => {},
  }
}

const pages: PageData[] = [
  { pageId: "pg001", pageNumber: 1, text: "Page 1 text" },
  { pageId: "pg002", pageNumber: 2, text: "Page 2 text" },
]

describe("buildTextCatalog", () => {
  it("extracts text from data-id elements in rendered HTML", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "text",
              reasoning: "",
              html: '<section><p data-id="pg001_gp001_tx001">Hello world</p><p data-id="pg001_gp001_tx002">Second paragraph</p></section>',
            },
          ],
        },
        pg002: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "text",
              reasoning: "",
              html: '<section><p data-id="pg002_gp001_tx001">Page two text</p></section>',
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, pages)

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "pg001_gp001_tx001", text: "Hello world" },
      { id: "pg001_gp001_tx002", text: "Second paragraph" },
      { id: "pg002_gp001_tx001", text: "Page two text" },
    ])
  })

  it("keeps a fixed-layout paragraph's line breaks as \"\\n\" so the reader shows them on boot (#1206)", async () => {
    // The reader swaps each [data-id] paragraph's content for its catalog text
    // on boot and renders "\n" as <br>; a catalog that dropped <br> joined the
    // words on either side of an author's Shift+Enter ("NOWnext").
    const attr = (v: unknown) => JSON.stringify(v).replace(/"/g, "&quot;")
    const broken = [{ text: "the sea NOW\nnext line.", style: { "font-size": "18px" } }]
    const formula = "<math><mi>x</mi><mo>&lt;</mo><mn>1</mn></math>"
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [{
            sectionIndex: 0,
            sectionType: "text",
            reasoning: "",
            html: '<div id="content">'
              // A saved Shift+Enter: <br> inside the original styled run.
              + `<p data-id="pg001_p002" data-segments="${attr(broken)}" style="position:absolute;top:140px"><span style="font-size:18px">the sea NOW<br>next line.</span></p>`
              // Spaces around a break, nested runs, a non-breaking space, a script and a trailing break.
              + `<p data-id="pg001_p003" data-segments="${attr([{ text: "a" }])}"><span style="color:red">Please\u00a0 stay </span><br> <span><b>away</b></span><script>x()</script><br></p>`
              // Math on a line keeps the exporter's escaped MathML form.
              + `<p data-id="pg001_p004" data-segments="${attr([{ text: "a" }])}"><span>If ${formula}</span><br><span>then  y</span></p>`
              // Without a break a fixed paragraph's text is exactly as before.
              + `<p data-id="pg001_p005" data-segments="${attr([{ text: "a" }])}"><span>one\n  two</span></p>`
              // Compatibility: a reflowable paragraph (no data-segments) is unchanged by this scope.
              + '<p data-id="pg001_n006">first<br>second</p>'
              + "</div>",
          }],
        },
      },
    })

    const result = await buildTextCatalog(storage, [{ pageId: "pg001", pageNumber: 1, text: "" }])

    expect(result.entries.map(({ id, text }) => ({ id, text }))).toEqual([
      { id: "pg001_p002", text: "the sea NOW\nnext line." },
      { id: "pg001_p003", text: "Please stay\naway\n" },
      { id: "pg001_p004", text: `If ${formula}\nthen y` },
      { id: "pg001_p005", text: "one two" },
      { id: "pg001_n006", text: "firstsecond" },
    ])
    // The catalog text of the saved paragraph is its segment text exactly.
    expect(result.entries[0].text).toBe(broken.map((segment) => segment.text).join(""))
  })

  it("keeps imported MathML so the packaged reader still renders formulas", async () => {
    const formula = "<math><mrow><msup><mi>a</mi><mn>2</mn></msup><mo>&lt;</mo><mn>1</mn></mrow></math>"
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [{
            sectionIndex: 0,
            sectionType: "text",
            reasoning: "",
            html: `<section><p data-id="pg001_n001">Se ${formula}, então</p><p data-id="pg001_n002">\\frac{1}{2}</p></section>`,
          }],
        },
      },
    })

    const result = await buildTextCatalog(storage, [{ pageId: "pg001", pageNumber: 1, text: "" }])

    expect(result.entries.map(({ id, text }) => ({ id, text }))).toEqual([
      { id: "pg001_n001", text: `Se ${formula}, então` },
      // Studio-rendered pages carry LaTeX text, which stays as it was.
      { id: "pg001_n002", text: "\\frac{1}{2}" },
    ])
  })

  it("looks up captions for img data-ids", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "images_only",
              reasoning: "",
              html: '<section><img data-id="pg001_im001" src="placeholder" alt="test" /></section>',
            },
          ],
        },
      },
      "image-captioning": {
        pg001: {
          captions: [
            { imageId: "pg001_im001", reasoning: "...", caption: "A beautiful sunset" },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "pg001_im001", text: "A beautiful sunset" },
    ])
  })

  it("scopes legacy activity IDs by identity instead of reading position", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionId: "pg001",
              sectionIndex: 0,
              sectionType: "activity_multiple_choice",
              reasoning: "",
              html: '<section><div data-id="pg001_gp001_tx001">Question</div><div data-id="activity_gen_opt1">Option A</div><div data-id="activity_gen_opt2">Option B</div></section>',
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "pg001_gp001_tx001", text: "Question" },
      { id: "pg001__activity_gen_opt1", text: "Option A" },
      { id: "pg001__activity_gen_opt2", text: "Option B" },
    ])
  })

  it("builds glossary entries with gl prefix", async () => {
    const storage = createMockStorage({
      glossary: {
        book: {
          items: [
            { word: "Photosynthesis", definition: "The process by which plants make food", variations: [], emojis: [] },
            { word: "Mitosis", definition: "Cell division process", variations: [], emojis: [] },
          ],
          pageCount: 5,
          generatedAt: "2024-01-01T00:00:00.000Z",
        },
      },
    })

    const result = await buildTextCatalog(storage, [])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "gl001", text: "Photosynthesis" },
      { id: "gl001_def", text: "The process by which plants make food" },
      { id: "gl002", text: "Mitosis" },
      { id: "gl002_def", text: "Cell division process" },
    ])
  })

  it("preserves explicit glossary ids for manual entries", async () => {
    const storage = createMockStorage({
      glossary: {
        book: {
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
          generatedAt: "2024-01-01T00:00:00.000Z",
        },
      },
    })

    const result = await buildTextCatalog(storage, [])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "gl_manual_soil", text: "Soil" },
      { id: "gl_manual_soil_def", text: "The top layer of earth" },
    ])
  })

  it("builds quiz entries with qz prefix", async () => {
    const storage = createMockStorage({
      "quiz-generation": {
        book: {
          generatedAt: "2024-01-01T00:00:00.000Z",
          language: "en",
          pagesPerQuiz: 3,
          quizzes: [
            {
              quizIndex: 0,
              afterPageId: "pg003",
              pageIds: ["pg001", "pg002", "pg003"],
              question: "What is 2+2?",
              options: [
                { text: "3", explanation: "Too low" },
                { text: "4", explanation: "Correct!" },
                { text: "5", explanation: "Too high" },
              ],
              answerIndex: 1,
              reasoning: "...",
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "qz001_que", text: "What is 2+2?" },
      { id: "qz001_o0", text: "3" },
      { id: "qz001_o0_exp", text: "Too low" },
      { id: "qz001_o1", text: "4" },
      { id: "qz001_o1_exp", text: "Correct!" },
      { id: "qz001_o2", text: "5" },
      { id: "qz001_o2_exp", text: "Too high" },
    ])
  })

  it("keys quiz entries by the stored quizId, so inserting a quiz cannot steal them", async () => {
    // Two quizzes with stable ids, stored with the newcomer FIRST in the array.
    // Before quizIds, the array position drove the key: the new quiz would have
    // taken `qz001_*` and inherited the existing quiz's translations and audio.
    const storage = createMockStorage({
      "quiz-generation": {
        book: {
          generatedAt: "2024-01-01T00:00:00.000Z",
          language: "en",
          pagesPerQuiz: 3,
          quizzes: [
            {
              quizId: "qz002",
              quizIndex: 0,
              afterPageId: "pg001",
              pageIds: ["pg001"],
              question: "Inserted first?",
              options: [
                { text: "a", explanation: "" },
                { text: "b", explanation: "" },
                { text: "c", explanation: "" },
              ],
              answerIndex: 0,
              reasoning: "...",
            },
            {
              quizId: "qz001",
              quizIndex: 1,
              afterPageId: "pg003",
              pageIds: ["pg003"],
              question: "Original?",
              options: [
                { text: "a", explanation: "" },
                { text: "b", explanation: "" },
                { text: "c", explanation: "" },
              ],
              answerIndex: 0,
              reasoning: "...",
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [])

    expect(result.entries.find((e) => e.id === "qz001_que")?.text).toBe("Original?")
    expect(result.entries.find((e) => e.id === "qz002_que")?.text).toBe("Inserted first?")
  })

  it("skips empty text nodes", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "text",
              reasoning: "",
              html: '<section><p data-id="pg001_gp001_tx001">  </p><p data-id="pg001_gp001_tx002">Real text</p></section>',
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "pg001_gp001_tx002", text: "Real text" },
    ])
  })

  it("skips pages with no web-rendering data", async () => {
    const storage = createMockStorage({})

    const result = await buildTextCatalog(storage, pages)

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([])
  })

  it("skips images with no caption", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "images_only",
              reasoning: "",
              html: '<section><img data-id="pg001_im001" src="placeholder" alt="test" /></section>',
            },
          ],
        },
      },
      // No image-captioning node
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([])
  })

  it("combines all sources into a single catalog", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "text",
              reasoning: "",
              html: '<section><p data-id="pg001_gp001_tx001">Hello</p><img data-id="pg001_im001" src="x" /></section>',
            },
          ],
        },
      },
      "image-captioning": {
        pg001: {
          captions: [
            { imageId: "pg001_im001", reasoning: "...", caption: "A photo" },
          ],
        },
      },
      glossary: {
        book: {
          items: [{ word: "Hello", definition: "A greeting", variations: [], emojis: [] }],
          pageCount: 1,
          generatedAt: "2024-01-01T00:00:00.000Z",
        },
      },
      "quiz-generation": {
        book: {
          generatedAt: "2024-01-01T00:00:00.000Z",
          language: "en",
          pagesPerQuiz: 1,
          quizzes: [
            {
              quizIndex: 0,
              afterPageId: "pg001",
              pageIds: ["pg001"],
              question: "What is hello?",
              options: [
                { text: "A greeting", explanation: "Correct" },
                { text: "A farewell", explanation: "Wrong" },
                { text: "A color", explanation: "Wrong" },
              ],
              answerIndex: 0,
              reasoning: "...",
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toHaveLength(11)
    // Page text
    expect(result.entries[0]).toMatchObject({ id: "pg001_gp001_tx001", text: "Hello" })
    // Image caption
    expect(result.entries[1]).toMatchObject({ id: "pg001_im001", text: "A photo" })
    // Glossary
    expect(result.entries[2]).toMatchObject({ id: "gl001", text: "Hello" })
    expect(result.entries[3]).toMatchObject({ id: "gl001_def", text: "A greeting" })
    // Quiz
    expect(result.entries[4]).toMatchObject({ id: "qz001_que", text: "What is hello?" })
  })

  it("includes generatedAt timestamp", async () => {
    const storage = createMockStorage({})
    const result = await buildTextCatalog(storage, [])
    expect(result.generatedAt).toBeDefined()
    expect(new Date(result.generatedAt).getTime()).not.toBeNaN()
  })

  it("emits activity answer entries with _ans_ IDs", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "activity_fill_in_the_blank",
              reasoning: "",
              html: '<section><p data-id="pg001_gp001_tx001">The [[blank:item-1]] is hot.</p></section>',
              activityAnswers: { "item-1": "sun", "item-2": "moon" },
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "",
          sections: [
            {
              sectionId: "pg001_section_0",
              sectionType: "activity_fill_in_the_blank",
              nodes: [],
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toContainEqual({ id: "pg001_section_0_ans_item-1", text: "sun" })
    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toContainEqual({ id: "pg001_section_0_ans_item-2", text: "moon" })
  })

  it("stringifies boolean and number answer values", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "activity_fill_in_the_blank",
              reasoning: "",
              html: '<section><p data-id="pg001_gp001_tx001">Text</p></section>',
              activityAnswers: { "item-1": true, "item-2": 42 },
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "",
          sections: [
            {
              sectionId: "pg001_sec001",
              sectionType: "activity_fill_in_the_blank",
              nodes: [],
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toContainEqual({ id: "pg001_sec001_ans_item-1", text: "true" })
    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toContainEqual({ id: "pg001_sec001_ans_item-2", text: "42" })
  })

  it("omits all catalog contributions when no sectioning row resolves the section id", async () => {
    // sectionIds are allocated once and never reused, so they cannot be derived
    // from `sectionIndex`. Emitting a guessed id would attach these answers'
    // translations and generated audio to whichever section owns that id.
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "activity_fill_in_the_blank",
              reasoning: "",
              html: '<section><p data-id="pg001_gp001_tx001">Text</p></section>',
              activityAnswers: { "item-1": "sun" },
            },
          ],
        },
      },
    }, false)

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries).toEqual([])
  })

  it("skips sections without activity answers", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "text",
              reasoning: "",
              html: '<section><p data-id="pg001_gp001_tx001">Hello</p></section>',
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([{ id: "pg001_gp001_tx001", text: "Hello" }])
    expect(result.entries.some((e) => e.id.includes("_ans_"))).toBe(false)
  })

  it("extracts leaf data-id text from custom-activity sections", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "activity_custom_drag_drop",
              reasoning: "",
              html:
                '<section data-section-type="activity_custom_drag_drop" data-id="pg001_s0" role="activity">' +
                '<h3 data-id="text-pg001-30">Drag and Drop</h3>' +
                '<p data-id="text-pg001-31">Drag each item.</p>' +
                '<div data-id="text-pg001-32">Autonomous</div>' +
                "</section>",
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "text-pg001-30", text: "Drag and Drop" },
      { id: "text-pg001-31", text: "Drag each item." },
      { id: "text-pg001-32", text: "Autonomous" },
    ])
  })

  it("does not leak inline <script> source into custom-activity catalog entries", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "activity_custom_drag_drop",
              reasoning: "",
              html:
                '<section data-section-type="activity_custom_drag_drop" data-id="pg001_s0" role="activity">' +
                '<p data-id="text-pg001-1">Visible prompt</p>' +
                '<script>window.adtRegisterCustomActivity(section, { validate: () => true, reset: () => {} });</script>' +
                "</section>",
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "text-pg001-1", text: "Visible prompt" },
    ])
    for (const entry of result.entries) {
      expect(entry.text).not.toMatch(/adtRegisterCustomActivity/)
      expect(entry.text).not.toMatch(/window\./)
    }
  })

  it("skips wrapper data-id elements that contain other data-id descendants", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "activity_custom_drag_drop",
              reasoning: "",
              html:
                '<section data-id="pg001_s0">' +
                '<div data-id="text-pg001-1">Outer wrapper text leaf</div>' +
                '<div data-id="text-pg001-2">Another leaf</div>' +
                "</section>",
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.find((e) => e.id === "pg001_s0")).toBeUndefined()
    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toEqual([
      { id: "text-pg001-1", text: "Outer wrapper text leaf" },
      { id: "text-pg001-2", text: "Another leaf" },
    ])
  })

  it("produces unique answer IDs for multiple sections with same item keys", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "activity_fill_in_the_blank",
              reasoning: "",
              html: '<section><p data-id="pg001_gp001_tx001">First</p></section>',
              activityAnswers: { "item-1": "alpha" },
            },
            {
              sectionIndex: 1,
              sectionType: "activity_fill_in_the_blank",
              reasoning: "",
              html: '<section><p data-id="pg001_gp002_tx001">Second</p></section>',
              activityAnswers: { "item-1": "beta" },
            },
          ],
        },
      },
      "page-sectioning": {
        pg001: {
          reasoning: "",
          sections: [
            {
              sectionId: "pg001_section_0",
              sectionType: "activity_fill_in_the_blank",
              nodes: [],
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
            },
            {
              sectionId: "pg001_section_1",
              sectionType: "activity_fill_in_the_blank",
              nodes: [],
              backgroundColor: "#ffffff",
              textColor: "#000000",
              pageNumber: 1,
              isPruned: false,
            },
          ],
        },
      },
    })

    const result = await buildTextCatalog(storage, [pages[0]])

    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toContainEqual({ id: "pg001_section_0_ans_item-1", text: "alpha" })
    expect(result.entries.map(({ locations: _locations, ...entry }) => entry)).toContainEqual({ id: "pg001_section_1_ans_item-1", text: "beta" })
  })
})

describe("extractTextCatalogEntriesFromHtml", () => {
  it("recovers leaf text and image alternative text from edited pages", () => {
    expect(extractTextCatalogEntriesFromHtml(`
      <main data-id="wrapper">
        <p data-id="pg001_n001">Edited <strong>book text</strong></p>
        <img data-id="pg001_im001" alt="An edited image description">
        <script data-id="script-entry">doNotNarrate()</script>
      </main>
    `)).toEqual([
      { id: "pg001_n001", text: "Edited book text" },
      { id: "pg001_im001", text: "An edited image description" },
    ])
  })

  it("recovers exported math in the same MathML form texts.json carries", () => {
    // Export converts catalog LaTeX to MathML in both the page and texts.json;
    // flattening it to text content ("35=35") would make every formula look edited.
    const formula = '<math><mrow><mfrac><mn>3</mn><msqrt><mn>5</mn></msqrt></mfrac><mo>&lt;</mo>'
      + '<mtext>\u00a0</mtext><mspace width="0pt" height="0.5em"></mspace><mi>x</mi></mrow></math>'
    expect(extractTextCatalogEntriesFromHtml(`
      <p data-id="pg001_n001">${formula}</p>
      <p data-id="pg001_n002">(UFV-MG)  A expressão ${formula}, é &amp; mais</p>
      <p data-id="pg001_n003">Plain\u00a0 text</p>
    `)).toEqual([
      { id: "pg001_n001", text: formula },
      { id: "pg001_n002", text: `(UFV-MG) A expressão ${formula}, é & mais` },
      { id: "pg001_n003", text: "Plain text" },
    ])
  })

  it("recovers a fixed-layout paragraph's line break as the same \"\\n\" the export catalog carries (#1206)", () => {
    const segments = JSON.stringify([{ text: "NOW\nnext", style: { "font-size": "18px" } }]).replace(/"/g, "&quot;")
    expect(extractTextCatalogEntriesFromHtml(
      `<div id="content"><p data-id="pg001_p002" data-segments="${segments}"><span style="font-size:18px">NOW<br>next</span></p></div>`,
    )).toEqual([{ id: "pg001_p002", text: "NOW\nnext" }])
  })

  it("recovers one entry for the desktop and mobile copies of a responsive element", () => {
    // Studio's own exports repeat a data-id across responsive layouts.
    const html = `
      <div id="content">
        <div class="hidden md:block">
          <p data-id="pg001_n001">Shared text</p>
          <p data-id="activity_gen_q">Question</p>
        </div>
        <div class="md:hidden">
          <p data-id="pg001_n001">Shared text</p>
          <p data-id="activity_gen_q">Question</p>
        </div>
        <p data-id="activity_gen_a">Answer</p>
      </div>
    `
    expect(extractTextCatalogEntriesFromHtml(html, "pg001")).toEqual([
      { id: "pg001_n001", text: "Shared text" },
      { id: "pg001_ac001", text: "Question" },
      { id: "pg001_ac002", text: "Answer" },
    ])
    expect([...exportedActivityCatalogIds(html, "pg001")]).toEqual([
      ["activity_gen_q", "pg001_ac001"],
      ["activity_gen_a", "pg001_ac002"],
    ])
  })

  it("uses the exported content root and rewrites generated activity ids", () => {
    expect(extractTextCatalogEntriesFromHtml(`
      <h1 data-id="runtime-title">Runtime chrome</h1>
      <div id="content">
        <p data-id="activity_gen_question">Question</p>
        <p data-id="activity_gen_answer">Answer</p>
      </div>
    `, "pg003")).toEqual([
      { id: "pg003_ac001", text: "Question" },
      { id: "pg003_ac002", text: "Answer" },
    ])
  })
})

describe("buildTextCatalog — element-audio (SPEC-0014)", () => {
  const page = pages[0]

  const renderingFixture = (pageId = "pg001", nodeId = "pg001_im001") => ({
    "web-rendering": {
      [pageId]: {
        sections: [{
          sectionIndex: 0,
          sectionType: "images_only",
          reasoning: "",
          html: `<section><img data-id="${nodeId}" src="placeholder" alt="Mago" /></section>`,
        }],
      },
    },
  })

  const artifactFixture = (entries: Array<{ nodeId: string; text: string }>, pageId = "pg001") => ({
    "element-audio": {
      [pageId]: { entries, generatedAt: "2026-11-16T00:00:00.000Z" },
    },
  })

  it("AC-2: emits the synthetic ${nodeId}_audio entry from the artifact", async () => {
    const storage = createMockStorage({
      ...renderingFixture(),
      ...artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries).toContainEqual({
      id: "pg001_im001_audio",
      text: "Mago",
      locations: [{ pageId: "pg001", sectionId: "pg001_fixture_0", role: "element-audio" }],
    })
  })

  it("AC-19: the synthetic entry carries pageId, sectionId and role element-audio", async () => {
    const storage = createMockStorage({
      ...renderingFixture(),
      ...artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }]),
    })

    const entry = (await buildTextCatalog(storage, [page])).entries.find((item) => item.id === "pg001_im001_audio")
    expect(entry?.locations).toEqual([{ pageId: "pg001", sectionId: "pg001_fixture_0", role: "element-audio" }])
  })

  it("AC-24: a non-image artifact row is neither catalogued nor classified as authored", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [{
            sectionIndex: 0,
            sectionType: "content",
            reasoning: "",
            html: '<section><p data-id="pg001_t001">Body</p></section>',
          }],
        },
      },
      ...artifactFixture([{ nodeId: "pg001_t001", text: "Mago" }]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries.find((entry) => entry.id === "pg001_t001_audio")).toBeUndefined()
    expect(collectElementAudioTextIds(storage).has("pg001_t001_audio")).toBe(false)
  })

  it("AC-24: a cleared script is neither catalogued nor classified as authored", async () => {
    const storage = createMockStorage({
      ...renderingFixture(),
      ...artifactFixture([{ nodeId: "pg001_im001", text: "   " }]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries.find((entry) => entry.id === "pg001_im001_audio")).toBeUndefined()
    expect(collectElementAudioTextIds(storage).has("pg001_im001_audio")).toBe(false)
  })

  it("AC-6: rebuilds re-emit the entry from the artifact", async () => {
    const storage = createMockStorage({
      ...renderingFixture(),
      ...artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }]),
    })

    const first = await buildTextCatalog(storage, [page])
    const second = await buildTextCatalog(storage, [page])

    expect(second.entries).toEqual(first.entries)
    expect(second.entries).toContainEqual(expect.objectContaining({ id: "pg001_im001_audio", text: "Mago" }))
  })

  it("AC-8/AC-23: does not synthesise the script when the page has no web-rendering (artifact kept)", async () => {
    const storage = createMockStorage(artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }]))

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries).toEqual([])
    expect(storage.getLatestNodeData("element-audio", "pg001")?.data).toMatchObject({
      entries: [{ nodeId: "pg001_im001", text: "Mago" }],
    })
  })

  it("AC-23: does not synthesise the script when the rendering is malformed (artifact kept)", async () => {
    const storage = createMockStorage({
      "web-rendering": { pg001: { sections: "not-an-array" } },
      ...artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }]),
    }, false)

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries).toEqual([])
    expect(storage.getLatestNodeData("element-audio", "pg001")?.data).toMatchObject({
      entries: [{ nodeId: "pg001_im001", text: "Mago" }],
    })
  })

  it("AC-6: skips whitespace-only scripts", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [{
            sectionIndex: 0,
            sectionType: "images_only",
            reasoning: "",
            html: '<section><img data-id="pg001_im001" src="placeholder" alt="Mago" /><img data-id="pg001_im002" src="placeholder" alt="Dragón" /></section>',
          }],
        },
      },
      ...artifactFixture([
        { nodeId: "pg001_im001", text: "   " },
        { nodeId: "pg001_im002", text: "Mago" },
      ]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries.some((entry) => entry.id === "pg001_im001_audio")).toBe(false)
    expect(result.entries).toContainEqual(expect.objectContaining({ id: "pg001_im002_audio", text: "Mago" }))
  })

  it("AC-6: a corrupt artifact does not break the catalog", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [{
            sectionIndex: 0,
            sectionType: "text",
            reasoning: "",
            html: '<section><p data-id="pg001_t001">Hello</p><img data-id="pg001_im001" src="placeholder" alt="Mago" /></section>',
          }],
        },
      },
      "element-audio": { pg001: { entries: "not-an-array", generatedAt: "t" } },
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries.some((entry) => entry.id.endsWith("_audio"))).toBe(false)
    expect(result.entries).toContainEqual(expect.objectContaining({ id: "pg001_t001", text: "Hello" }))
  })

  it("AC-23: an orphan nodeId is not synthesised (artifact kept)", async () => {
    const storage = createMockStorage({
      ...renderingFixture(),
      ...artifactFixture([{ nodeId: "pg999_im999", text: "Orphan" }]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries.some((entry) => entry.id === "pg999_im999_audio")).toBe(false)
    expect(storage.getLatestNodeData("element-audio", "pg001")?.data).toMatchObject({
      entries: [{ nodeId: "pg999_im999", text: "Orphan" }],
    })
  })

  it("AC-24: a legacy non-image entry stays in the artifact but is not synthesised", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [
            {
              sectionIndex: 0,
              sectionType: "images_only",
              reasoning: "",
              html: '<section><p data-id="pg001_t001">Hola</p><img data-id="pg001_im001" alt="" /></section>',
            },
          ],
        },
      },
      ...artifactFixture([{ nodeId: "pg001_t001", text: "Hola" }]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries.some((entry) => entry.id === "pg001_t001_audio")).toBe(false)
    expect(result.entries).toContainEqual(expect.objectContaining({ id: "pg001_t001", text: "Hola" }))
    expect(storage.getLatestNodeData("element-audio", "pg001")?.data).toMatchObject({
      entries: [{ nodeId: "pg001_t001", text: "Hola" }],
    })
  })

  it("AC-23: a script in a pruned section is not synthesised (artifact kept)", async () => {
    const storage = createMockStorage({
      ...renderingFixture(),
      "page-sectioning": {
        pg001: {
          reasoning: "",
          sections: [{
            sectionId: "pg001_s001",
            sectionType: "images_only",
            nodes: [],
            backgroundColor: "white",
            textColor: "black",
            pageNumber: 1,
            isPruned: true,
          }],
        },
      },
      ...artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries.some((entry) => entry.id === "pg001_im001_audio")).toBe(false)
    expect(storage.getLatestNodeData("element-audio", "pg001")?.data).toMatchObject({
      entries: [{ nodeId: "pg001_im001", text: "Mago" }],
    })
  })

  it("AC-22: a moved image keeps its script at the element's current page and section", async () => {
    const movedPage = { pageId: "pg002", pageNumber: 2, text: "" }
    const storage = createMockStorage({
      ...renderingFixture("pg002", "pg001_im001"),
      ...artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }], "pg001"),
    })

    const result = await buildTextCatalog(storage, [page, movedPage])

    expect(result.entries).toContainEqual({
      id: "pg001_im001_audio",
      text: "Mago",
      locations: [{ pageId: "pg002", sectionId: "pg002_fixture_0", role: "element-audio" }],
    })
  })

  it("AC-26: a duplicate nodeId keeps the first entry and does not hide the page", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [{
            sectionIndex: 0,
            sectionType: "images_only",
            reasoning: "",
            html: '<section><img data-id="pg001_im001" src="placeholder" alt="Mago" /><img data-id="pg001_im002" src="placeholder" alt="Dragón" /></section>',
          }],
        },
      },
      ...artifactFixture([
        { nodeId: "pg001_im001", text: "Mago" },
        { nodeId: "pg001_im001", text: "Maga" },
        { nodeId: "pg001_im002", text: "Dragón" },
      ]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries).toContainEqual(expect.objectContaining({ id: "pg001_im001_audio", text: "Mago" }))
    expect(result.entries).toContainEqual(expect.objectContaining({ id: "pg001_im002_audio", text: "Dragón" }))
    expect(result.entries.filter((entry) => entry.id === "pg001_im001_audio")).toHaveLength(1)
  })

  it("AC-26: a first empty duplicate does not suppress a valid second entry", async () => {
    const storage = createMockStorage({
      ...renderingFixture(),
      ...artifactFixture([
        { nodeId: "pg001_im001", text: "   " },
        { nodeId: "pg001_im001", text: "Mago" },
      ]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries).toContainEqual(expect.objectContaining({ id: "pg001_im001_audio", text: "Mago" }))
  })

  it("AC-26: a duplicate nodeId across two page artifacts is a visible conflict", async () => {
    const movedPage = { pageId: "pg002", pageNumber: 2, text: "" }
    const storage = createMockStorage({
      ...renderingFixture("pg001", "pg001_im001"),
      "element-audio": {
        pg001: { entries: [{ nodeId: "pg001_im001", text: "Mago" }], generatedAt: "t" },
        pg002: { entries: [{ nodeId: "pg001_im001", text: "Maga" }], generatedAt: "t" },
      },
    })

    const result = await buildTextCatalog(storage, [page, movedPage])

    expect(result.conflicts?.some((conflict) => conflict.id === "pg001_im001_audio")).toBe(true)
  })

  it("AC-22: a duplicate data-id across pages resolves to the first page", async () => {
    const secondPage = { pageId: "pg002", pageNumber: 2, text: "" }
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [{
            sectionIndex: 0,
            sectionType: "images_only",
            reasoning: "",
            html: '<section><img data-id="pg001_im001" src="placeholder" alt="Mago" /></section>',
          }],
        },
        pg002: {
          sections: [{
            sectionIndex: 0,
            sectionType: "images_only",
            reasoning: "",
            html: '<section><img data-id="pg001_im001" src="placeholder" alt="Mago" /></section>',
          }],
        },
      },
      ...artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }]),
    })

    const entry = (await buildTextCatalog(storage, [page, secondPage])).entries.find((item) => item.id === "pg001_im001_audio")
    expect(entry?.locations?.[0]).toMatchObject({ pageId: "pg001" })
  })

  it("AC-26: an invalid entry does not hide the valid entries on the page", async () => {
    const storage = createMockStorage({
      ...renderingFixture(),
      ...artifactFixture([
        { text: "missing nodeId" } as never,
        { nodeId: "pg001_im001", text: "Mago" },
      ]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries).toContainEqual(expect.objectContaining({ id: "pg001_im001_audio", text: "Mago" }))
  })

  it("AC-14: no element-audio node leaves the catalog unchanged", async () => {
    const storage = createMockStorage(renderingFixture())

    const result = await buildTextCatalog(storage, [page])

    expect(result.entries.some((entry) => entry.id.endsWith("_audio"))).toBe(false)
  })

  it("AC-19: a legacy real id ending _audio is recorded as a conflict, not thrown", async () => {
    const storage = createMockStorage({
      "web-rendering": {
        pg001: {
          sections: [{
            sectionIndex: 0,
            sectionType: "text",
            reasoning: "",
            html: '<section><span data-id="pg001_im001_audio">Legacy text</span><img data-id="pg001_im001" src="placeholder" alt="Mago" /></section>',
          }],
        },
      },
      ...artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }]),
    })

    const result = await buildTextCatalog(storage, [page])

    expect(result.conflicts?.some((conflict) => conflict.id === "pg001_im001_audio")).toBe(true)
  })

  it("AC-15: the synthetic entry does not alter existing entries", async () => {
    const baselineStorage = createMockStorage(renderingFixture())
    const baseline = await buildTextCatalog(baselineStorage, [page])

    const withAudioStorage = createMockStorage({
      ...renderingFixture(),
      ...artifactFixture([{ nodeId: "pg001_im001", text: "Mago" }]),
    })
    const withAudio = await buildTextCatalog(withAudioStorage, [page])

    expect(withAudio.entries.filter((entry) => !entry.id.endsWith("_audio"))).toEqual(baseline.entries)
  })
})
