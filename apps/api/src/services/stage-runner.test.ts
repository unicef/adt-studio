import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PIPELINE, type AppConfig, type ProgressEvent } from "@adt/types"
import { computeSpeechCacheKey, stripEmojis, retireSectionIds, outputEvidence } from "@adt/pipeline"
import { GeminiNoAudioError } from "@adt/llm"
import { createBookStorage, openBookDb, writeSectioningLifecycle } from "@adt/storage"
import {
  buildStageRunnerImageClassifyConfig,
  createStageRunner,
  processWithConcurrency,
  RunCancelledError,
} from "./stage-runner.js"
import { createBookEventBus } from "./book-event-bus.js"
import { createPageErrorDecisions } from "./page-error-decisions.js"
import { readSkippedPageIds, writeSkippedPageIds } from "./page-skips.js"

const {
  capturedCaptionInputs,
  captionPageImagesMock,
  generateSpeechFileMock,
  easyReadGenerateObjectMock,
  generateBookOutlineMock,
  renderPageMock,
  sectionPageMock,
  transcribeWithWhisperMock,
} = vi.hoisted(() => {
  const capturedCaptionInputs: unknown[] = []
  return {
    capturedCaptionInputs,
    captionPageImagesMock: vi.fn(async (input: unknown) => {
      capturedCaptionInputs.push(input)
      return { captions: [] }
    }),
    easyReadGenerateObjectMock: vi.fn(),
    generateBookOutlineMock: vi.fn(),
    generateSpeechFileMock: vi.fn(),
    renderPageMock: vi.fn(async () => ({ sections: [] })),
    sectionPageMock: vi.fn(async () => ({ reasoning: "", sections: [] })),
    transcribeWithWhisperMock: vi.fn(),
  }
})

vi.mock("@adt/pipeline", async () => {
  const actual = await vi.importActual<typeof import("@adt/pipeline")>(
    "@adt/pipeline"
  )
  return {
    ...actual,
    captionPageImages: captionPageImagesMock,
    generateBookOutline: generateBookOutlineMock,
    generateSpeechFile: generateSpeechFileMock,
    renderPage: renderPageMock,
    sectionPage: sectionPageMock,
  }
})

vi.mock("@adt/llm", async () => {
  const actual = await vi.importActual<typeof import("@adt/llm")>("@adt/llm")
  return {
    ...actual,
    createLLMModel: vi.fn(() => ({
      generateObject: easyReadGenerateObjectMock,
    })),
    transcribeWithWhisper: transcribeWithWhisperMock,
  }
})

beforeEach(() => {
  easyReadGenerateObjectMock.mockReset()
  generateBookOutlineMock.mockReset()
  easyReadGenerateObjectMock.mockImplementation(async (options: {
    context?: { texts?: Array<{ text: string }> }
    validate?: (raw: unknown, context: unknown) => { valid: boolean; errors: string[] }
  }) => {
    const texts = options.context?.texts ?? []
    const object = { texts: texts.map((text) => `Easy: ${text.text}`) }
    const validation = options.validate?.(object, options.context)
    if (validation && !validation.valid) {
      throw new Error(validation.errors.join("\n"))
    }
    return { object, usage: { inputTokens: 1, outputTokens: 1 } }
  })
})

/** The step completed and its completion event carries no warning and no message. */
function expectCompletionWithoutWarnings(events: ProgressEvent[], step: string): void {
  const completion = events.find((event) => event.type === "step-complete" && event.step === step)
  expect(completion).toBeDefined()
  expect(completion).not.toHaveProperty("warnings")
  expect(completion && "message" in completion ? completion.message : undefined).toBeUndefined()
}

function pngBuffer(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAGCAYAAADkOT91AAAAH0lEQVR4AV3BwREAMAiAMMr+O1ufHsmbxSEhISEh8QGPSwQIxMxWxQAAAABJRU5ErkJggg==",
    "base64",
  )
}

function writeBaseConfig(configPath: string): void {
  fs.writeFileSync(
    configPath,
    `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
`
  )
}

function writeSecondarySpeechConfig(
  configPath: string,
  options: {
    provider: "openai" | "azure" | "gemini" | "elevenlabs"
    voice: string
    model?: string
    label?: string
  },
): void {
  const secondaryLines = [
    `      provider: ${options.provider}`,
    ...(options.model ? [`      model: ${options.model}`] : []),
    `      voice: ${options.voice}`,
    ...(options.label ? [`      label: ${options.label}`] : []),
  ].join("\n")
  fs.writeFileSync(
    configPath,
    `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
 secondary_voices:
   en:
${secondaryLines}
`,
 )
}

// These runner fixtures represent published, owned content, not omitted imports.
function seedContentOwner(storage: ReturnType<typeof createBookStorage>): void {
  storage.putNodeData("page-sectioning", "pg001", { reasoning: "", sections: [{ sectionId: "pg001_sec001", sectionType: "content", backgroundColor: "white", textColor: "black", pageNumber: 1, isPruned: false, nodes: [] }] })
}

function seedCaptionBook(
  booksDir: string,
  label: string,
  bookSummary?: string
): void {
  const storage = createBookStorage(label, booksDir)
  try {
    storage.putExtractedPage({
      pageId: "pg001",
      pageNumber: 1,
      text: "Page text",
      pageImage: {
        imageId: "pg001_page",
        buffer: Buffer.from("fake-page-image"),
        format: "png",
        hash: "hash-page",
        width: 800,
        height: 600,
      },
      images: [
        {
          imageId: "pg001_im001",
          buffer: Buffer.from("fake-image"),
          format: "png",
          hash: "hash-image",
          width: 400,
          height: 300,
        },
      ],
    })

    seedContentOwner(storage)
    storage.putNodeData("web-rendering", "pg001", {
      sections: [
        {
          sectionIndex: 0,
          sectionId: "pg001_sec001",
          sectionType: "content",
          reasoning: "",
          html: '<section><img data-id="pg001_im001" src="x" /></section>',
        },
      ],
    })

    if (bookSummary) {
      storage.putNodeData("book-summary", "book", { summary: bookSummary })
    }
  } finally {
    storage.close()
  }
}

function seedStoryboardBook(booksDir: string, label: string, pageCount = 1): void {
  const storage = createBookStorage(label, booksDir)
  try {
    for (let pageNumber = 1; pageNumber <= pageCount; pageNumber++) {
      const pageId = `pg${String(pageNumber).padStart(3, "0")}`
      storage.putExtractedPage({
        pageId,
        pageNumber,
        text: "Page text",
        pageImage: {
          imageId: `${pageId}_page`,
          buffer: Buffer.from("fake-page-image"),
          format: "png",
          hash: `hash-page-${pageId}`,
          width: 800,
          height: 600,
        },
        images: [
          {
            imageId: `${pageId}_im001`,
            buffer: Buffer.from("fake-image"),
            format: "png",
            hash: `hash-image-${pageId}`,
            width: 400,
            height: 300,
          },
        ],
      })
  
      storage.putNodeData("page-sectioning", pageId, {
        reasoning: "existing sectioning",
        sections: [
          {
            sectionId: `${pageId}_sec001`,
            sectionType: "content",
            backgroundColor: "#ffffff",
            textColor: "#000000",
            pageNumber,
            isPruned: false,
            nodes: [
              {
                nodeId: `${pageId}_n001`,
                isPruned: false,
                role: "text",
                text: "Hello",
              },
            ],
          },
        ],
      })
    }
  } finally {
    storage.close()
  }
}

function seedEasyReadBook(booksDir: string, label: string): void {
  const storage = createBookStorage(label, booksDir)
  try {
    storage.putExtractedPage({
      pageId: "pg001",
      pageNumber: 1,
      text: "Original text",
      pageImage: {
        imageId: "pg001_page",
        buffer: Buffer.from("fake-page-image"),
        format: "png",
        hash: "hash-page",
        width: 800,
        height: 600,
      },
      images: [],
    })

    storage.putNodeData("page-sectioning", "pg001", {
      reasoning: "",
      sections: [
        {
          sectionId: "pg001_sec001",
          sectionType: "text_only",
          backgroundColor: "#fff",
          textColor: "#000",
          pageNumber: 1,
          isPruned: false,
          nodes: [],
        },
      ],
    })

    storage.putNodeData("web-rendering", "pg001", {
      sections: [
        {
          sectionId: "pg001_sec001",
          sectionIndex: 0,
          sectionType: "text_only",
          reasoning: "",
          html: '<section><p data-id="pg001_tx001">Original text</p></section>',
        },
      ],
    })

  } finally {
    storage.close()
  }
}

function readyCoreTtsEntry(id: string, text: string) {
  return {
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
  }
}

function seedTextAndSpeechBook(
  booksDir: string,
  label: string,
  extraEntries: Array<{ id: string; text: string }> = [],
): void {
  const storage = createBookStorage(label, booksDir)
  try {
    storage.putExtractedPage({
      pageId: "pg001",
      pageNumber: 1,
      text: "Page text",
      pageImage: {
        imageId: "pg001_page",
        buffer: Buffer.from("fake-page-image"),
        format: "png",
        hash: "hash-page",
        width: 800,
        height: 600,
      },
      images: [],
    })

    seedContentOwner(storage)
    // The text catalog is rebuilt from the rendered HTML, so extra entries have
    // to exist here too or they vanish when the translate stage re-runs.
    storage.putNodeData("web-rendering", "pg001", {
      sections: [
        {
          sectionIndex: 0,
          sectionId: "pg001_sec001",
          sectionType: "content",
          reasoning: "",
          html: [
            '<p data-id="pg001_t001">Hello world</p>',
            ...extraEntries.map((e) => `<p data-id="${e.id}">${e.text}</p>`),
          ].join(""),
        },
      ],
    })

    storage.putNodeData("text-catalog", "book", {
      entries: [{ id: "pg001_t001", text: "Hello world" }, ...extraEntries],
      generatedAt: "2026-01-01T00:00:00.000Z",
    })
    storage.putNodeData("core-tts-catalog", "en", {
      language: "en",
      generatedAt: "2026-01-01T00:00:00.000Z",
      entries: [
        readyCoreTtsEntry("pg001_t001", "Hello world"),
        ...extraEntries.map((e) => readyCoreTtsEntry(e.id, e.text)),
      ],
    })
  } finally {
    storage.close()
  }
}

describe("buildStageRunnerImageClassifyConfig", () => {
  it("injects getImageBytes so min_stddev filtering can decode image bytes", () => {
    const config: AppConfig = {
      role_types: { section_text: "Main body text" },
      structure_types: { paragraph: "Paragraph" },
      image_filters: {
        min_side: 100,
        min_stddev: 2,
        meaningfulness: true,
      },
    }
    const expectedBytes = Buffer.from("fake-image-bytes")
    const storage = {
      getImageBase64: (_imageId: string) => expectedBytes.toString("base64"),
    }

    const imageConfig = buildStageRunnerImageClassifyConfig(config, storage)

    expect(imageConfig.filters).toEqual({
      min_side: 100,
      min_stddev: 2,
      meaningfulness: true,
    })
    expect(imageConfig.getImageBytes).toBeTypeOf("function")
    expect(imageConfig.getImageBytes?.("pg001_im001")).toEqual(expectedBytes)
  })
})

describe("createStageRunner assembled-book hierarchy rebuild", () => {
  let tmpDir = ""

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
    tmpDir = ""
  })

  it("rebuilds a stale outline from stored pages before page sectioning", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-outline-rebuild-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
section_types:
  content: Content
`,
    )

    const storage = createBookStorage("assembled", booksDir)
    try {
      storage.putExtractedPage({
        pageId: "pg001",
        pageNumber: 1,
        text: "Chapter One",
        pageImage: {
          imageId: "pg001_page",
          buffer: pngBuffer(),
          format: "png",
          hash: "page-hash",
          width: 4,
          height: 6,
        },
        images: [],
      })
      storage.putNodeData("book-outline", "book", {
        reasoning: "Stale part-local outline.",
        entries: [],
        styleClusters: [],
      })
      for (const step of PIPELINE.find((stage) => stage.name === "extract")!.steps) {
        if (step.name !== "book-outline") storage.markStepCompleted(step.name)
      }
      // Deliberately no completed book-outline step: merge invalidation uses
      // the step lifecycle, even when an older version remains inspectable.
    } finally {
      storage.close()
    }

    const rebuilt = {
      reasoning: "Authoritative assembled-book outline.",
      styleClusters: [
        { styleClusterId: "chapter-style", description: "Chapter", level: 1 },
      ],
      entries: [
        {
          outlineId: "outline-001",
          title: "Chapter One",
          level: 1,
          kind: "chapter",
          pageId: "pg001",
          pageNumber: 1,
          sourceCandidateIds: ["pg001_hc001"],
          parentId: null,
          styleClusterId: "chapter-style",
          confidence: 0.95,
        },
      ],
    }
    generateBookOutlineMock.mockResolvedValue(rebuilt)
    sectionPageMock.mockClear()

    const events: ProgressEvent[] = []
    await createStageRunner().run(
      "assembled",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "sectioning",
        toStage: "sectioning",
      },
      { emit: (event) => events.push(event) },
    )

    expect(generateBookOutlineMock).toHaveBeenCalledTimes(1)
    expect(sectionPageMock).toHaveBeenCalledTimes(1)
    expect(sectionPageMock.mock.calls[0][0]).toMatchObject({
      outline: {
        entries: rebuilt.entries,
        styleClusters: rebuilt.styleClusters,
      },
    })
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "step-start", step: "book-outline" }),
      expect.objectContaining({ type: "step-complete", step: "book-outline" }),
      expect.objectContaining({ type: "step-complete", step: "page-sectioning" }),
      expect.objectContaining({ type: "stage-complete", stage: "sectioning" }),
    ]))

    const verified = createBookStorage("assembled", booksDir)
    try {
      expect(verified.getLatestNodeData("book-outline", "book")).toMatchObject({
        version: 2,
        data: rebuilt,
      })
      expect(verified.getStepRuns()).toEqual(expect.arrayContaining([
        expect.objectContaining({ step: "book-outline", status: "done" }),
        expect.objectContaining({ step: "page-sectioning", status: "done" }),
      ]))
    } finally {
      verified.close()
    }
  })

  it("does not let a partially extracted normal book bypass Extract prerequisites", async () => {
    sectionPageMock.mockClear()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-outline-prereqs-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
section_types:
  content: Content
`,
    )
    const storage = createBookStorage("partial", booksDir)
    try {
      storage.putExtractedPage({
        pageId: "pg001",
        pageNumber: 1,
        text: "Partial extraction",
        pageImage: {
          imageId: "pg001_page",
          buffer: pngBuffer(),
          format: "png",
          hash: "page-hash",
          width: 4,
          height: 6,
        },
        images: [],
      })
      storage.markStepCompleted("extract")
    } finally {
      storage.close()
    }

    await expect(createStageRunner().run(
      "partial",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "sectioning",
        toStage: "sectioning",
      },
      { emit: () => {} },
    )).rejects.toThrow("Extract prerequisites complete")
    expect(generateBookOutlineMock).not.toHaveBeenCalled()
    expect(sectionPageMock).not.toHaveBeenCalled()
  })
})

// SPEC-0024: the sectioning and render steps have to hand `sectionPage()` and
// `renderPage()` the direction the book's pages are written in. The prompt
// tests cover what the prompts do with it; these cover that it arrives.
describe("createStageRunner page direction", () => {
  const RIGHT_TO_LEFT = "editing_language: ur\noutput_languages:\n  - ur\n"
  // The pages of such a book are read left to right; only a translation is not.
  const LEFT_TO_RIGHT_WITH_TRANSLATION = "editing_language: en\noutput_languages:\n  - en\n  - ur\n"
  const LEFT_TO_RIGHT_ONLY = "editing_language: en\noutput_languages:\n  - en\n"

  let tmpDir = ""

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
    tmpDir = ""
  })

  function setUp(languages: string): { booksDir: string; promptsDir: string; configPath: string } {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-page-direction-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)
    fs.appendFileSync(configPath, `section_types:\n  content: Content\n${languages}`)
    return { booksDir, promptsDir, configPath }
  }

  /** Runs the sectioning stage on a one-page book and returns the direction `sectionPage()` was given. */
  async function sectionedPageDirection(languages: string): Promise<unknown> {
    const { booksDir, promptsDir, configPath } = setUp(languages)
    const storage = createBookStorage("directed", booksDir)
    try {
      storage.putExtractedPage({
        pageId: "pg001",
        pageNumber: 1,
        text: "Chapter One",
        pageImage: {
          imageId: "pg001_page",
          buffer: pngBuffer(),
          format: "png",
          hash: "page-hash",
          width: 4,
          height: 6,
        },
        images: [],
      })
      storage.putNodeData("book-outline", "book", { reasoning: "", entries: [], styleClusters: [] })
      for (const step of PIPELINE.find((stage) => stage.name === "extract")!.steps) {
        storage.markStepCompleted(step.name)
      }
    } finally {
      storage.close()
    }

    sectionPageMock.mockClear()
    await createStageRunner().run(
      "directed",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "sectioning",
        toStage: "sectioning",
      },
      { emit: () => {} },
    )

    expect(sectionPageMock).toHaveBeenCalledTimes(1)
    return (sectionPageMock.mock.calls[0] as unknown as Array<{ pageDirection?: unknown }>)[0].pageDirection
  }

  /** Re-renders a one-page book and returns the direction `renderPage()` was given. */
  async function renderedPageDirection(languages: string): Promise<unknown> {
    const { booksDir, promptsDir, configPath } = setUp(languages)
    seedStoryboardBook(booksDir, "directed")

    renderPageMock.mockClear()
    await createStageRunner().run(
      "directed",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "storyboard",
        toStage: "storyboard",
        renderOnly: true,
      },
      { emit: () => {} },
    )

    expect(renderPageMock).toHaveBeenCalledTimes(1)
    return (renderPageMock.mock.calls[0] as unknown as Array<{ pageDirection?: unknown }>)[0].pageDirection
  }

  it("saves a page skipped in Sectioning, retries it on the next run and lets Storyboard finish without it", async () => {
    const { booksDir, promptsDir, configPath } = setUp(LEFT_TO_RIGHT_ONLY)
    const storage = createBookStorage("skip-sectioning", booksDir)
    try {
      for (const pageId of ["pg001", "pg002"]) {
        storage.putExtractedPage({
          pageId,
          pageNumber: Number(pageId.slice(2)),
          text: "Page text",
          pageImage: { imageId: `${pageId}_page`, buffer: pngBuffer(), format: "png", hash: `hash-${pageId}`, width: 4, height: 6 },
          images: [],
        })
      }
      storage.putNodeData("book-outline", "book", { reasoning: "", entries: [], styleClusters: [] })
      for (const step of PIPELINE.find((stage) => stage.name === "extract")!.steps) {
        storage.markStepCompleted(step.name)
      }
    } finally {
      storage.close()
    }
    const run = (fromStage: string, toStage: string, events: ProgressEvent[] = []) => createStageRunner().run(
      "skip-sectioning",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage,
        toStage,
        renderOnly: fromStage === "storyboard",
        pageErrorPolicy: "ask",
        requestPageDecision: async () => "skip",
      },
      { emit: (event) => events.push(event) },
    )
    sectionPageMock.mockClear()
    sectionPageMock.mockImplementation(async (...args: unknown[]) => {
      if ((args[0] as { pageId: string }).pageId === "pg002") throw new Error("sectioning failed")
      return { reasoning: "", sections: [] }
    })

    try {
      await run("sectioning", "sectioning")
      const saved = createBookStorage("skip-sectioning", booksDir)
      try {
        expect(readSkippedPageIds(saved)).toEqual(["pg002"])
      } finally {
        saved.close()
      }

      sectionPageMock.mockClear()
      await run("sectioning", "sectioning")
      expect(sectionPageMock.mock.calls.map((call) => (call[0] as { pageId: string }).pageId)).toContain("pg002")

      renderPageMock.mockClear()
      const events: ProgressEvent[] = []
      await run("storyboard", "storyboard", events)
      expect(renderPageMock.mock.calls.map((call) => (call[0] as { pageId: string }).pageId)).not.toContain("pg002")
      expect(events).toContainEqual(expect.objectContaining({
        type: "step-complete",
        step: "web-rendering",
        message: "Completed with 1 page(s) skipped: pg002.",
        warnings: [{ kind: "pages-skipped", count: 1, pageIds: ["pg002"] }],
        outputComplete: true,
      }))
      const afterStoryboard = createBookStorage("skip-sectioning", booksDir)
      try {
        expect(readSkippedPageIds(afterStoryboard)).toEqual(["pg002"])
        writeSkippedPageIds(afterStoryboard, [])
      } finally {
        afterStoryboard.close()
      }

      const unskipped: ProgressEvent[] = []
      await run("storyboard", "storyboard", unskipped)
      expect(unskipped).toContainEqual(expect.objectContaining({ type: "step-complete", step: "web-rendering", outputComplete: false }))
      const missingInput = createBookStorage("skip-sectioning", booksDir)
      try {
        expect(readSkippedPageIds(missingInput)).toEqual([])
      } finally {
        missingInput.close()
      }
    } finally {
      sectionPageMock.mockImplementation(async () => ({ reasoning: "", sections: [] }))
    }
  })

  it("AC-17: sectioning is given rtl for a book whose source language is right-to-left", async () => {
    expect(await sectionedPageDirection(RIGHT_TO_LEFT)).toBe("rtl")
  })

  it("AC-17: sectioning is given ltr for a left-to-right book with a right-to-left translation", async () => {
    expect(await sectionedPageDirection(LEFT_TO_RIGHT_WITH_TRANSLATION)).toBe("ltr")
  })

  it("AC-17: sectioning is given no direction for a book with no right-to-left language", async () => {
    expect(await sectionedPageDirection(LEFT_TO_RIGHT_ONLY)).toBeUndefined()
  })

  it("AC-11: rendering is given rtl for a book whose source language is right-to-left", async () => {
    expect(await renderedPageDirection(RIGHT_TO_LEFT)).toBe("rtl")
  })

  it("AC-11: rendering is given ltr for a left-to-right book with a right-to-left translation", async () => {
    expect(await renderedPageDirection(LEFT_TO_RIGHT_WITH_TRANSLATION)).toBe("ltr")
  })

  it("AC-11: rendering is given no direction for a book with no right-to-left language", async () => {
    expect(await renderedPageDirection(LEFT_TO_RIGHT_ONLY)).toBeUndefined()
  })
})

describe("createStageRunner captions step", () => {
  let tmpDir = ""

  beforeEach(() => {
    capturedCaptionInputs.length = 0
    captionPageImagesMock.mockReset().mockImplementation(async (input: unknown) => { capturedCaptionInputs.push(input); return { captions: [] } })
    generateSpeechFileMock.mockReset()
    generateSpeechFileMock.mockResolvedValue(undefined)
    transcribeWithWhisperMock.mockReset()
    transcribeWithWhisperMock.mockResolvedValue({
      text: "Hello world",
      duration: 1,
      words: [
        { word: "Hello", start: 0, end: 0.45 },
        { word: "world", start: 0.45, end: 0.9 },
      ],
    })
    renderPageMock.mockClear()
    sectionPageMock.mockClear()
  })

  afterEach(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
      tmpDir = ""
    }
  })

  it("passes book summary to captionPageImages when summary exists", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-captions-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)

    seedCaptionBook(
      booksDir,
      "with-summary",
      "A grade 3 science textbook about the water cycle."
    )

    const runner = createStageRunner()
    await runner.run(
      "with-summary",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "captions",
        toStage: "captions",
      },
      { emit: () => {} }
    )

    expect(captionPageImagesMock).toHaveBeenCalledTimes(1)
    const firstInput = capturedCaptionInputs[0] as { bookSummary?: string }
    expect(firstInput.bookSummary).toBe(
      "A grade 3 science textbook about the water cycle."
    )
  })

  it("omits book summary when summary node is missing", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-captions-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)

    seedCaptionBook(booksDir, "without-summary")

    const runner = createStageRunner()
    await runner.run(
      "without-summary",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "captions",
        toStage: "captions",
      },
      { emit: () => {} }
    )

    expect(captionPageImagesMock).toHaveBeenCalledTimes(1)
    const firstInput = capturedCaptionInputs[0] as { bookSummary?: string }
    expect(firstInput.bookSummary).toBeUndefined()
  })

  it("preserves a manual caption wholesale when captioning is re-run", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-captions-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)

    seedCaptionBook(booksDir, "rerun-manual")

    // The user manually edited this caption.
    {
      const storage = createBookStorage("rerun-manual", booksDir)
      try {
        storage.putNodeData("image-captioning", "pg001", {
          captions: [
            { imageId: "pg001_im001", reasoning: "edited", caption: "A cat on a mat", source: "manual" },
          ],
        })
      } finally {
        storage.close()
      }
    }

    // Re-run: the model returns a different caption (and would even flag it decorative).
    captionPageImagesMock.mockImplementationOnce(async (input: unknown) => {
      capturedCaptionInputs.push(input)
      return {
        captions: [
          { imageId: "pg001_im001", reasoning: "looks decorative", caption: "", decorative: true },
        ],
      }
    })

    const runner = createStageRunner()
    await runner.run(
      "rerun-manual",
      { booksDir, credentials: { openai: { apiKey: "sk-test" } }, promptsDir, configPath, fromStage: "captions", toStage: "captions" },
      { emit: () => {} }
    )

    const storage = createBookStorage("rerun-manual", booksDir)
    try {
      const stored = storage.getLatestNodeData("image-captioning", "pg001")?.data as {
        captions: Array<{ imageId: string; caption: string; decorative?: boolean; source?: string }>
      }
      const cap = stored.captions.find((x) => x.imageId === "pg001_im001")
      // Manual entry is preserved wholesale — text, no decorative, still manual.
      expect(cap?.caption).toBe("A cat on a mat")
      expect(cap?.decorative).toBeUndefined()
      expect(cap?.source).toBe("manual")
    } finally {
      storage.close()
    }
  })

  it("regenerates an AI-sourced caption on re-run", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-captions-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)

    seedCaptionBook(booksDir, "rerun-ai")

    // A prior AI-generated caption (no manual edit).
    {
      const storage = createBookStorage("rerun-ai", booksDir)
      try {
        storage.putNodeData("image-captioning", "pg001", {
          captions: [
            { imageId: "pg001_im001", reasoning: "old", caption: "Old caption", source: "ai", input: outputEvidence("old-inputs", { caption: "Old caption", decorative: false }) },
          ],
        })
      } finally {
        storage.close()
      }
    }

    captionPageImagesMock.mockImplementationOnce(async (input: unknown) => {
      capturedCaptionInputs.push(input)
      return {
        captions: [{ imageId: "pg001_im001", reasoning: "fresh", caption: "New caption" }],
      }
    })

    const runner = createStageRunner()
    await runner.run(
      "rerun-ai",
      { booksDir, credentials: { openai: { apiKey: "sk-test" } }, promptsDir, configPath, fromStage: "captions", toStage: "captions" },
      { emit: () => {} }
    )

    const storage = createBookStorage("rerun-ai", booksDir)
    try {
      const stored = storage.getLatestNodeData("image-captioning", "pg001")?.data as {
        captions: Array<{ imageId: string; caption: string; source?: string }>
      }
      const cap = stored.captions.find((x) => x.imageId === "pg001_im001")
      // AI entry is regenerated with the fresh caption, stamped source:"ai".
      expect(cap?.caption).toBe("New caption")
      expect(cap?.source).toBe("ai")
    } finally {
      storage.close()
    }
  })
})

describe("createStageRunner storyboard render-only", () => {
  let tmpDir = ""

  afterEach(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
      tmpDir = ""
    }
  })

  it("skips page sectioning and re-renders from existing section data", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-storyboard-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)
    seedStoryboardBook(booksDir, "render-only")
    writeSectioningLifecycle(path.join(booksDir, "render-only"), "dynamic", true)

    const events: ProgressEvent[] = []
    const controller = new AbortController()
    const runner = createStageRunner()
    await runner.run(
      "render-only",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "storyboard",
        toStage: "storyboard",
        renderOnly: true,
        signal: controller.signal,
      },
      { emit: (event) => events.push(event) }
    )

    expect(sectionPageMock).not.toHaveBeenCalled()
    expect(renderPageMock).toHaveBeenCalledTimes(1)
    const renderSignal = (renderPageMock.mock.calls[0]?.[5] as { signal: AbortSignal }).signal
    expect(renderSignal.aborted).toBe(false)
    controller.abort()
    expect(renderSignal.aborted).toBe(true)
    // The step must be marked running before any page work, otherwise the UI
    // shows "Starting…" until the first page completes its full render loop.
    const renderStartIndex = events.findIndex(
      (event) => event.type === "step-start" && event.step === "web-rendering"
    )
    const renderCompleteIndex = events.findIndex(
      (event) => event.type === "step-complete" && event.step === "web-rendering"
    )
    expect(renderStartIndex).toBeGreaterThanOrEqual(0)
    expect(renderCompleteIndex).toBeGreaterThan(renderStartIndex)
    // page-sectioning is not part of the storyboard stage (it lives in the
    // sectioning stage), so running storyboard in render-only mode should
    // neither complete nor emit any events for page-sectioning.
    expect(
      events.some(
        (event) =>
          event.type === "step-complete" && event.step === "page-sectioning"
      )
    ).toBe(false)
  })

  function createPageSkips() {
    const skipped = new Set<string>()
    const listeners = new Set<(pageId: string) => void>()
    const resumeListeners = new Set<(pageId: string) => void>()
    return {
      listeners,
      resumeListeners,
      skip(pageId: string) {
        skipped.add(pageId)
        for (const listener of listeners) listener(pageId)
      },
      resume(pageId: string) {
        skipped.delete(pageId)
        for (const listener of resumeListeners) listener(pageId)
      },
      pageSkips: {
        isSkipped: (pageId: string) => skipped.has(pageId),
        onSkip: (listener: (pageId: string) => void) => {
          listeners.add(listener)
          return () => {
            listeners.delete(listener)
          }
        },
        onResume: (listener: (pageId: string) => void) => {
          resumeListeners.add(listener)
          return () => {
            resumeListeners.delete(listener)
          }
        },
        close: vi.fn(() => {
          expect(resumeListeners.size).toBe(0)
        }),
      },
    }
  }

  type RunOptions = Parameters<ReturnType<typeof createStageRunner>["run"]>[1]

  async function runStoryboard(
    label: string,
    pageSkips: RunOptions["pageSkips"],
    overrides: Partial<RunOptions> = {},
    pageCount = 1,
  ) {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-storyboard-skip-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    writeBaseConfig(configPath)
    seedStoryboardBook(booksDir, label, pageCount)
    const events: ProgressEvent[] = []
    await createStageRunner().run(
      label,
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "storyboard",
        toStage: "storyboard",
        renderOnly: true,
        signal: new AbortController().signal,
        pageSkips,
        ...overrides,
      },
      { emit: (event) => events.push(event) }
    )
    const storage = createBookStorage(label, booksDir)
    try {
      return { events, booksDir, promptsDir, configPath, rendering: storage.getLatestNodeData("web-rendering", "pg001"), skippedPageIds: readSkippedPageIds(storage) }
    } finally {
      storage.close()
    }
  }

  it("aborts an in-flight page the user skips and still completes the step", async () => {
    const skips = createPageSkips()
    renderPageMock.mockImplementationOnce(async (...args: unknown[]) => {
      const { signal } = args[5] as { signal: AbortSignal }
      skips.skip("pg001")
      signal.throwIfAborted()
      return { sections: [] }
    })

    const { events, rendering } = await runStoryboard("skip-in-flight", skips.pageSkips)

    expect(rendering).toBeNull()
    expect(events.some((event) => event.type === "step-error")).toBe(false)
    expect(events).toContainEqual(expect.objectContaining({
      type: "step-complete",
      step: "web-rendering",
      message: "Completed with 1 page(s) skipped: pg001.",
      warnings: [{ kind: "pages-skipped", count: 1, pageIds: ["pg001"] }],
    }))
    expect(skips.listeners.size).toBe(0)
  })

  it("does not publish a skipped page whose renderer ignores the abort", async () => {
    const skips = createPageSkips()
    renderPageMock.mockImplementationOnce(async () => {
      skips.skip("pg001")
      return { sections: [] }
    })

    const { events, rendering } = await runStoryboard("skip-ignored-signal", skips.pageSkips)

    expect(rendering).toBeNull()
    expect(events).toContainEqual(expect.objectContaining({
      type: "step-complete",
      step: "web-rendering",
      message: "Completed with 1 page(s) skipped: pg001.",
      warnings: [{ kind: "pages-skipped", count: 1, pageIds: ["pg001"] }],
    }))
  })

  it("re-renders a page resumed after the user skipped its failure in the page-error dialog", async () => {
    const label = "resume-after-failure-skip"
    const bus = createBookEventBus()
    bus.addListener(label, () => {})
    const decisions = createPageErrorDecisions(bus)
    decisions.openPageSkips(label)
    let releaseSecondPage!: () => void
    const secondPageHeld = new Promise<void>((resolve) => { releaseSecondPage = resolve })
    let firstPageAttempts = 0
    renderPageMock.mockClear()
    renderPageMock.mockImplementation(async (...args: unknown[]) => {
      const { pageId } = args[0] as { pageId: string }
      if (pageId === "pg001" && ++firstPageAttempts === 1) throw new Error("render failed")
      if (pageId === "pg002") await secondPageHeld
      return { sections: [] }
    })

    try {
      const run = runStoryboard(
        label,
        {
          isSkipped: (pageId) => decisions.isPageSkipped(label, pageId),
          onSkip: (listener) => decisions.onPageSkip(label, listener),
          onResume: (listener) => decisions.onPageResume(label, listener),
          close: () => decisions.closePageSkips(label),
        },
        {
          pageErrorPolicy: "ask",
          requestPageDecision: (input) => decisions.requestDecision({ label, ...input }),
        },
        2,
      )
      await vi.waitFor(() => expect(decisions.getPendingDecisions(label)).toHaveLength(1))
      decisions.resolveDecision(decisions.getPendingDecisions(label)[0].decisionId, "skip")
      await vi.waitFor(() => expect(
        renderPageMock.mock.calls.some((call: unknown[]) => (call[0] as { pageId: string }).pageId === "pg002"),
      ).toBe(true))
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(decisions.getSkippedPages(label)).toEqual(["pg001"])

      expect(decisions.resumePages(label, ["pg001"])).toBe(true)
      releaseSecondPage()
      const { events, rendering } = await run

      expect(firstPageAttempts).toBe(2)
      expect(rendering).not.toBeNull()
      expect(decisions.getSkippedPages(label)).toEqual([])
      expectCompletionWithoutWarnings(events, "web-rendering")
    } finally {
      releaseSecondPage()
      renderPageMock.mockImplementation(async () => ({ sections: [] }))
    }
  })

  it("saves a skipped page, retries it on the next Storyboard run and clears it once rendered", async () => {
    const skips = createPageSkips()
    skips.skip("pg001")

    const first = await runStoryboard("skip-saved", skips.pageSkips)
    expect(first.skippedPageIds).toEqual(["pg001"])

    renderPageMock.mockClear()
    await createStageRunner().run(
      "skip-saved",
      {
        booksDir: first.booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir: first.promptsDir,
        configPath: first.configPath,
        fromStage: "storyboard",
        toStage: "storyboard",
        renderOnly: true,
      },
      { emit: () => undefined },
    )

    expect(renderPageMock).toHaveBeenCalledTimes(1)
    const storage = createBookStorage("skip-saved", first.booksDir)
    try {
      expect(readSkippedPageIds(storage)).toEqual([])
    } finally {
      storage.close()
    }
  })

  it("renders only the retried page in a retry run and clears its saved skip", async () => {
    const skips = createPageSkips()
    skips.skip("pg002")
    const first = await runStoryboard("restore-stages", skips.pageSkips, {}, 2)
    expect(first.skippedPageIds).toEqual(["pg002"])

    renderPageMock.mockClear()
    const events: ProgressEvent[] = []
    await createStageRunner().run(
      "restore-stages",
      {
        booksDir: first.booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir: first.promptsDir,
        configPath: first.configPath,
        fromStage: "storyboard",
        toStage: "storyboard",
        restorePageIds: ["pg002"],
      },
      { emit: (event) => events.push(event) },
    )

    expect(renderPageMock.mock.calls.map((call) => (call[0] as { pageId: string }).pageId)).toEqual(["pg002"])
    const storage = createBookStorage("restore-stages", first.booksDir)
    try {
      expect(readSkippedPageIds(storage)).toEqual([])
    } finally {
      storage.close()
    }
  })

  // A retry run renders only the retried pages. Its warning must still name the
  // pages that stay skipped, or a partial retry hides them (AC-30).
  async function retrySkippedPage(label: string, retrySkips: RunOptions["pageSkips"]) {
    const skips = createPageSkips()
    skips.skip("pg002")
    skips.skip("pg003")
    const first = await runStoryboard(label, skips.pageSkips, {}, 3)
    expect(first.skippedPageIds).toEqual(["pg002", "pg003"])

    renderPageMock.mockClear()
    const events: ProgressEvent[] = []
    await createStageRunner().run(
      label,
      {
        booksDir: first.booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir: first.promptsDir,
        configPath: first.configPath,
        fromStage: "storyboard",
        toStage: "storyboard",
        restorePageIds: ["pg003"],
        pageSkips: retrySkips,
      },
      { emit: (event) => events.push(event) },
    )
    const storage = createBookStorage(label, first.booksDir)
    try {
      return {
        completion: events.find((event) => event.type === "step-complete" && event.step === "web-rendering"),
        stored: storage.getStepRuns().find((run) => run.step === "web-rendering"),
        skippedPageIds: readSkippedPageIds(storage),
      }
    } finally {
      storage.close()
    }
  }

  it("AC-30: a retry that skips its page again still names the other skipped page", async () => {
    const again = createPageSkips()
    again.skip("pg003")

    const { completion, stored, skippedPageIds } = await retrySkippedPage("retry-skipped-again", again.pageSkips)

    expect(renderPageMock).not.toHaveBeenCalled()
    expect(skippedPageIds).toEqual(["pg002", "pg003"])
    const warnings = [{ kind: "pages-skipped", count: 2, pageIds: ["pg002", "pg003"] }]
    expect(completion).toEqual(expect.objectContaining({ message: "Completed with 2 page(s) skipped: pg002, pg003.", warnings }))
    expect(stored).toEqual(expect.objectContaining({ status: "done", warnings, warningSource: "recorded" }))
  })

  it("AC-30: a retry that renders its page still names the page left skipped", async () => {
    const { completion, stored, skippedPageIds } = await retrySkippedPage("retry-rendered", undefined)

    expect(renderPageMock.mock.calls.map((call) => (call[0] as { pageId: string }).pageId)).toEqual(["pg003"])
    expect(skippedPageIds).toEqual(["pg002"])
    const warnings = [{ kind: "pages-skipped", count: 1, pageIds: ["pg002"] }]
    expect(completion).toEqual(expect.objectContaining({ message: "Completed with 1 page(s) skipped: pg002.", warnings }))
    expect(stored).toEqual(expect.objectContaining({ status: "done", warnings, warningSource: "recorded" }))
  })

  it("names no page the book no longer has when a retry carries saved skips forward", async () => {
    const skips = createPageSkips()
    skips.skip("pg002")
    const first = await runStoryboard("retry-stale-skip", skips.pageSkips, {}, 2)
    const seeded = createBookStorage("retry-stale-skip", first.booksDir)
    try {
      writeSkippedPageIds(seeded, ["pg002", "pg009"])
    } finally {
      seeded.close()
    }

    const events: ProgressEvent[] = []
    await createStageRunner().run(
      "retry-stale-skip",
      {
        booksDir: first.booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir: first.promptsDir,
        configPath: first.configPath,
        fromStage: "storyboard",
        toStage: "storyboard",
        restorePageIds: ["pg002"],
      },
      { emit: (event) => events.push(event) },
    )

    expectCompletionWithoutWarnings(events, "web-rendering")
  })

  it("never starts a page skipped before its turn", async () => {
    const skips = createPageSkips()
    skips.skip("pg001")
    renderPageMock.mockClear()

    const { events, rendering } = await runStoryboard("skip-before-start", skips.pageSkips)

    expect(renderPageMock).not.toHaveBeenCalled()
    expect(rendering).toBeNull()
    expect(events).toContainEqual(expect.objectContaining({
      type: "step-complete",
      step: "web-rendering",
      message: "Completed with 1 page(s) skipped: pg001.",
      warnings: [{ kind: "pages-skipped", count: 1, pageIds: ["pg001"] }],
    }))
  })

  it("re-renders a page resumed after it was settled as skipped", async () => {
    const skips = createPageSkips()
    skips.skip("pg001")
    const isSkipped = skips.pageSkips.isSkipped
    let resumeScheduled = false
    skips.pageSkips.isSkipped = (pageId: string) => {
      if (!resumeScheduled) {
        resumeScheduled = true
        queueMicrotask(() => skips.resume(pageId))
      }
      return isSkipped(pageId)
    }
    renderPageMock.mockClear()

    const { events, rendering } = await runStoryboard("resume-after-skip", skips.pageSkips)

    expect(renderPageMock).toHaveBeenCalledTimes(1)
    expect(rendering).not.toBeNull()
    expectCompletionWithoutWarnings(events, "web-rendering")
    expect(skips.resumeListeners.size).toBe(0)
    expect(skips.pageSkips.close).toHaveBeenCalledOnce()
  })

  it("keeps rendering a page resumed while its skip was still aborting", async () => {
    const skips = createPageSkips()
    renderPageMock.mockClear()
    renderPageMock.mockImplementationOnce(async (...args: unknown[]) => {
      const { signal } = args[5] as { signal: AbortSignal }
      skips.skip("pg001")
      skips.resume("pg001")
      signal.throwIfAborted()
      return { sections: [] }
    })

    const { events, rendering } = await runStoryboard("resume-in-flight", skips.pageSkips)

    expect(renderPageMock).toHaveBeenCalledTimes(2)
    expect(rendering).not.toBeNull()
    expectCompletionWithoutWarnings(events, "web-rendering")
  })
})

describe("createStageRunner easy read step", () => {
  let tmpDir = ""

  afterEach(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
      tmpDir = ""
    }
  })

  it("generates for a single Easy Read stage run even when disabled by default", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-easy-read-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)
    seedEasyReadBook(booksDir, "explicit-easy-read")

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      "explicit-easy-read",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "easy-read",
        toStage: "easy-read",
      },
      { emit: (event) => events.push(event) }
    )

    expect(easyReadGenerateObjectMock).toHaveBeenCalledTimes(1)
    expect(
      events.some(
        (event) => event.type === "step-complete" && event.step === "easy-read"
      )
    ).toBe(true)

    const storage = createBookStorage("explicit-easy-read", booksDir)
    try {
      const row = storage.getLatestNodeData("easy-read", "book")
      expect(row?.data).toMatchObject({
        blocks: [
          {
            entries: [
              {
                sourceId: "pg001_tx001",
                easyReadId: "pg001_tx001_easy_read",
                originalText: "Original text",
                text: "Easy: Original text",
              },
            ],
          },
        ],
      })
      const easyReadStep = storage.getStepRuns().find((step) => step.step === "easy-read")
      expect(easyReadStep?.status).toBe("done")
    } finally {
      storage.close()
    }
  })
})

describe("createStageRunner translate without a prebuilt text-catalog", () => {
  let tmpDir = ""

  afterEach(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
      tmpDir = ""
    }
  })

  // The text-catalog is normally built by the easy-read stage. A standalone
  // translate run (or one after a caption/page edit cleared the catalog) must
  // rebuild it rather than silently skipping translation.
  it("rebuilds the missing text-catalog instead of skipping translation", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-translate-nocatalog-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
output_languages:
  - fr
`
    )

    // Seed a book with rendered text but NO text-catalog node.
    const seed = createBookStorage("translate-no-catalog", booksDir)
    try {
      seed.putExtractedPage({
        pageId: "pg001",
        pageNumber: 1,
        text: "Page text",
        pageImage: {
          imageId: "pg001_page",
          buffer: Buffer.from("fake-page-image"),
          format: "png",
          hash: "hash-page",
          width: 800,
          height: 600,
        },
        images: [],
      })
      seedContentOwner(seed)
      seed.putNodeData("web-rendering", "pg001", {
        sections: [
          {
            sectionIndex: 0,
            sectionId: "pg001_sec001",
            sectionType: "content",
            reasoning: "",
            html: '<p data-id="pg001_t001">Hello world</p>',
          },
        ],
      })
      expect(seed.getLatestNodeData("text-catalog", "book")).toBeFalsy()
    } finally {
      seed.close()
    }

    easyReadGenerateObjectMock.mockImplementation(async (options: {
      context?: { texts?: Array<{ text: string }> }
      validate?: (raw: unknown, context: unknown) => { valid: boolean; errors: string[] }
    }) => {
      const texts = options.context?.texts ?? []
      const object = { translations: texts.map((t) => `FR: ${t.text}`) }
      const validation = options.validate?.(object, options.context)
      if (validation && !validation.valid) {
        throw new Error(validation.errors.join("\n"))
      }
      return { object, usage: { inputTokens: 1, outputTokens: 1 } }
    })

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      "translate-no-catalog",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "translate",
      },
      { emit: (event) => events.push(event) }
    )

    // Translation must run, not skip.
    expect(
      events.some(
        (event) => event.type === "step-start" && event.step === "catalog-translation"
      )
    ).toBe(true)
    expect(
      events.some(
        (event) => event.type === "step-skip" && event.step === "catalog-translation"
      )
    ).toBe(false)

    const verify = createBookStorage("translate-no-catalog", booksDir)
    try {
      const catalog = verify.getLatestNodeData("text-catalog", "book")?.data as
        | { entries?: unknown[] }
        | undefined
      expect(catalog?.entries?.length).toBeGreaterThan(0)

      const frTranslation = verify.getLatestNodeData("text-catalog-translation", "fr")
        ?.data as { entries?: unknown[] } | undefined
      expect(frTranslation?.entries?.length).toBeGreaterThan(0)
    } finally {
      verify.close()
    }
  })

  // Regression: a present-but-empty text-catalog node (e.g. persisted by
  // GET /text-catalog when the book was opened before Storyboard rendered)
  // previously stuck — Translate only rebuilt when the node was absent, so the
  // empty catalog silently skipped all translation. Translate must rebuild it.
  it("rebuilds a stale empty text-catalog instead of skipping translation", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-translate-emptycatalog-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
output_languages:
  - fr
`
    )

    // Seed a book with rendered text AND a stale, empty text-catalog node.
    const seed = createBookStorage("translate-empty-catalog", booksDir)
    try {
      seed.putExtractedPage({
        pageId: "pg001",
        pageNumber: 1,
        text: "Page text",
        pageImage: {
          imageId: "pg001_page",
          buffer: Buffer.from("fake-page-image"),
          format: "png",
          hash: "hash-page",
          width: 800,
          height: 600,
        },
        images: [],
      })
      seedContentOwner(seed)
      seed.putNodeData("web-rendering", "pg001", {
        sections: [
          {
            sectionIndex: 0,
            sectionId: "pg001_sec001",
            sectionType: "content",
            reasoning: "",
            html: '<p data-id="pg001_t001">Hello world</p>',
          },
        ],
      })
      // The poison: a persisted catalog with zero entries.
      seed.putNodeData("text-catalog", "book", {
        entries: [],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      const seeded = seed.getLatestNodeData("text-catalog", "book")?.data as
        | { entries?: unknown[] }
        | undefined
      expect(seeded?.entries?.length).toBe(0)
    } finally {
      seed.close()
    }

    easyReadGenerateObjectMock.mockImplementation(async (options: {
      context?: { texts?: Array<{ text: string }> }
      validate?: (raw: unknown, context: unknown) => { valid: boolean; errors: string[] }
    }) => {
      const texts = options.context?.texts ?? []
      const object = { translations: texts.map((t) => `FR: ${t.text}`) }
      const validation = options.validate?.(object, options.context)
      if (validation && !validation.valid) {
        throw new Error(validation.errors.join("\n"))
      }
      return { object, usage: { inputTokens: 1, outputTokens: 1 } }
    })

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      "translate-empty-catalog",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "translate",
      },
      { emit: (event) => events.push(event) }
    )

    // Translation must run, not skip on the stale empty catalog.
    expect(
      events.some(
        (event) => event.type === "step-skip" && event.step === "catalog-translation"
      )
    ).toBe(false)
    expect(
      events.some(
        (event) => event.type === "step-start" && event.step === "catalog-translation"
      )
    ).toBe(true)

    const verify = createBookStorage("translate-empty-catalog", booksDir)
    try {
      const catalog = verify.getLatestNodeData("text-catalog", "book")?.data as
        | { entries?: unknown[] }
        | undefined
      expect(catalog?.entries?.length).toBeGreaterThan(0)

      const frTranslation = verify.getLatestNodeData("text-catalog-translation", "fr")
        ?.data as { entries?: unknown[] } | undefined
      expect(frTranslation?.entries?.length).toBeGreaterThan(0)
    } finally {
      verify.close()
    }
  })

  it("prepares a separate Core TTS catalog for a same-base regional output", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-regional-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
output_languages:
  - en-GB
`,
    )
    seedTextAndSpeechBook(booksDir, "regional-core-tts")

    const runner = createStageRunner()
    await runner.run(
      "regional-core-tts",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "translate",
      },
      { emit: () => undefined },
    )

    const storage = createBookStorage("regional-core-tts", booksDir)
    try {
      expect(storage.getLatestNodeData("text-catalog-translation", "en-GB")).toBeNull()
      expect(storage.getLatestNodeData("core-tts-catalog", "en-GB")?.data).toMatchObject({
        language: "en-GB",
        entries: [{ id: "pg001_t001", displayText: "Hello world" }],
      })
    } finally {
      storage.close()
    }
  })
})

describe("createStageRunner Google image translation", () => {
  let tmpDir: string
  let translatedId: string
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "google-image-translation-"))
    fs.writeFileSync(path.join(tmpDir, "config.yaml"), `
structure_types: {}
role_types: {}
default_model: google:gemini-2.5-flash
default_image_generation_model: google:gemini-3.1-flash-image
output_languages: [fr, es]
image_translation:
  enabled: true
  selected_image_ids: [pg001_im001]
`)
    fs.writeFileSync(path.join(tmpDir, "image_translation.liquid"), "Translate labels, preserving the diagram.")
    seedCaptionBook(tmpDir, "image-book")
    const storage = createBookStorage("image-book", tmpDir)
    try {
      fs.writeFileSync(path.join(tmpDir, "image-book", storage.getImageMeta("pg001_im001")!.relativePath), pngBuffer())
      translatedId = storage.putTranslatedImage({
        sourceImageId: "pg001_im001", pageId: "pg001", languageCode: "fr",
        buffer: pngBuffer(), width: 4, height: 6,
      })
    } finally { storage.close() }
    vi.stubEnv("OPENAI_API_KEY", "")
    vi.stubEnv("GOOGLE_API_KEY", "")
    vi.stubEnv("GOOGLE_GENERATIVE_AI_API_KEY", "")
    fs.writeFileSync(path.join(tmpDir, "core_tts_preparation.liquid"), "Test prompt")
    fetchMock.mockReset().mockImplementation(async () => Response.json({ status: "completed", steps: [
      { type: "model_output", content: [{ type: "image", mime_type: "image/png", data: pngBuffer().toString("base64") }] },
    ] }))
    vi.stubGlobal("fetch", fetchMock)
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  function run(credentials: Record<string, Record<string, string>>) {
    return createStageRunner().run("image-book", {
      booksDir: tmpDir, promptsDir: tmpDir, configPath: path.join(tmpDir, "config.yaml"),
      fromStage: "translate", toStage: "translate", credentials,
    }, { emit: () => undefined })
  }

  it("inherits the Google default, preserves a legacy variant and reuses the new target output", async () => {
    const before = createBookStorage("image-book", tmpDir)
    const legacy = before.getLatestNodeData("image-translation", translatedId)
    before.close()
    await run({ google: { apiKey: "google-test" } })
    await run({ google: { apiKey: "google-test" } })
    await run({}) // A no-op needs neither a credential nor another provider call.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const prompts = fetchMock.mock.calls.map(([, init]) => {
      expect(init!.headers).toHaveProperty("x-goog-api-key", "google-test")
      const body = JSON.parse(init!.body as string)
      expect(body.model).toBe("gemini-3.1-flash-image")
      expect(body.input[1].data).toBe(pngBuffer().toString("base64"))
      return body.input[0].text as string
    })
    expect(prompts.some((prompt) => prompt.includes("Target language: fr"))).toBe(false)
    expect(prompts.some((prompt) => prompt.includes("Target language: es"))).toBe(true)
    const storage = createBookStorage("image-book", tmpDir)
    try {
      expect(storage.getLatestNodeData("image-translation", translatedId)).toEqual(legacy)
      for (const language of ["fr", "es"]) {
        expect(storage.getImageDimensions(`pg001_im001_tr_${language}`)).toEqual({ width: 4, height: 6 })
      }
      expect(storage.getImageBase64("pg001_im001")).toBe(pngBuffer().toString("base64"))
    } finally { storage.close() }
  })

  it("rejects a missing Google key before clearing existing translated images", async () => {
    await expect(run({ openai: { apiKey: "irrelevant-openai-key" } })).rejects.toThrow('Provider "google" requires API key')
    const storage = createBookStorage("image-book", tmpDir)
    try { expect(storage.getImageBase64(translatedId)).toBe(pngBuffer().toString("base64")) }
    finally { storage.close() }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("createStageRunner speech Gemini partial failures", () => {
  let tmpDir = ""

  beforeEach(() => {
    generateSpeechFileMock.mockReset()
    generateSpeechFileMock.mockResolvedValue(undefined)
    transcribeWithWhisperMock.mockReset()
    transcribeWithWhisperMock.mockResolvedValue({
      text: "Hello world",
      duration: 1,
      words: [
        { word: "Hello", start: 0, end: 0.45 },
        { word: "world", start: 0.45, end: 0.9 },
      ],
    })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
      tmpDir = ""
    }
  })

  it("records an active step as error when a stage throws before emitting step-error", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-translate-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
output_languages:
  - fr
`
    )
    seedTextAndSpeechBook(booksDir, "catalog-translation-failure")

    easyReadGenerateObjectMock.mockImplementation(async (options: {
      context?: { texts?: Array<{ text: string }> }
      validate?: (raw: unknown, context: unknown) => { valid: boolean; errors: string[] }
    }) => {
      const invalid = { translations: [] }
      const validation = options.validate?.(invalid, options.context)
      if (validation && !validation.valid) {
        throw new Error(validation.errors.join("\n"))
      }
      return { object: invalid, usage: { inputTokens: 1, outputTokens: 1 } }
    })

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await expect(
      runner.run(
        "catalog-translation-failure",
        {
          booksDir,
          credentials: { openai: { apiKey: "sk-test" } },
          promptsDir,
          configPath,
          fromStage: "translate",
          toStage: "translate",
        },
        { emit: (event) => events.push(event) }
      )
    ).rejects.toThrow("Expected 1 translations but got 0")

    expect(
      events.some(
        (event) =>
          event.type === "step-error" &&
          event.step === "catalog-translation" &&
          event.error.includes("Expected 1 translations but got 0")
      )
    ).toBe(true)

    const storage = createBookStorage("catalog-translation-failure", booksDir)
    try {
      const catalogTranslationStep = storage
        .getStepRuns()
        .find((step) => step.step === "catalog-translation")
      expect(catalogTranslationStep?.status).toBe("error")
      expect(catalogTranslationStep?.error).toContain("Expected 1 translations but got 0")
    } finally {
      storage.close()
    }
  })

  it("completes the Gemini TTS step with gaps when some audio items permanently fail", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
  providers:
    gemini:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, "gemini-tts-failure")

    // A non-retryable error (not a 429 or a transient 5xx/empty-audio) fails
    // the item immediately, standing in for an item that never converts.
    generateSpeechFileMock.mockRejectedValueOnce(
      new Error("Gemini TTS request failed (400): request rejected")
    )

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      "gemini-tts-failure",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )

    // The step completes with gaps rather than erroring, so the stage finishes
    // and downstream export isn't blocked by a stray failed item.
    expect(
      events.some(
        (event) => event.type === "step-complete" && event.step === "tts"
      )
    ).toBe(true)
    // ...but the failure is still reported. Gemini used to be the one provider
    // whose failures emitted nothing at all, which is how issue #846's reporter
    // ended up with silently missing audio and no explanation.
    const ttsErrors = events.filter(
      (event) => event.type === "step-error" && event.step === "tts"
    )
    expect(ttsErrors.length).toBeGreaterThan(0)

    const storage = createBookStorage("gemini-tts-failure", booksDir)
    try {
      const ttsStep = storage.getStepRuns().find((step) => step.step === "tts")
      expect(ttsStep?.status).toBe("done")
      // The failed item is persisted per-language for the Speech view to surface.
      const ttsOutput = storage.getLatestNodeData("tts", "en")?.data as
        | { failed?: Array<{ textId: string; error: string }> }
        | undefined
      expect(ttsOutput?.failed?.length).toBeGreaterThan(0)
    } finally {
      storage.close()
    }
  })

  it("retries rate-limited Gemini TTS items and completes the step when a retry succeeds", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
  providers:
    gemini:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, "gemini-tts-retry")

    generateSpeechFileMock
      .mockRejectedValueOnce(
        new Error(
          "Gemini TTS request failed (429): Quota exceeded. Please retry in 0s."
        )
      )
      .mockResolvedValueOnce(undefined)

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      "gemini-tts-retry",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )

    expect(generateSpeechFileMock).toHaveBeenCalledTimes(2)
    expect(
      events.some(
        (event) => event.type === "step-complete" && event.step === "tts"
      )
    ).toBe(true)
    expect(
      events.some(
        (event) =>
          event.type === "step-error" &&
          event.step === "tts" &&
          event.error.includes("Missing Gemini audio can be generated one by one")
      )
    ).toBe(false)

    const storage = createBookStorage("gemini-tts-retry", booksDir)
    try {
      const ttsStep = storage.getStepRuns().find((step) => step.step === "tts")
      expect(ttsStep?.status).toBe("done")
    } finally {
      storage.close()
    }
  })

  it("retries transient Gemini TTS server errors and completes the step when a retry succeeds", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
  providers:
    gemini:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, "gemini-tts-transient")

    // A transient 500 on the first attempt, then success — the item must not
    // be permanently failed just because Gemini had a server-side hiccup.
    generateSpeechFileMock
      .mockRejectedValueOnce(
        new Error(
          "Gemini TTS request failed (500): An internal error has occurred. Please retry"
        )
      )
      .mockResolvedValueOnce(undefined)

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      "gemini-tts-transient",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )

    expect(generateSpeechFileMock).toHaveBeenCalledTimes(2)
    expect(
      events.some(
        (event) => event.type === "step-complete" && event.step === "tts"
      )
    ).toBe(true)
    expect(
      events.some(
        (event) => event.type === "step-error" && event.step === "tts"
      )
    ).toBe(false)

    const storage = createBookStorage("gemini-tts-transient", booksDir)
    try {
      const ttsStep = storage.getStepRuns().find((step) => step.step === "tts")
      expect(ttsStep?.status).toBe("done")
    } finally {
      storage.close()
    }
  })

  // SPEC-0018: the probe gate and the bounded round, on the per-entry path.
  //
  // `generateSpeechFile` is mocked in this file, so the stand-in below does
  // what the real one does around a provider request: it asks the run's
  // controls first (the gate sits there), and reports audio when it has some.
  //
  // The answers are DELAYED on purpose. `processWithConcurrency` launches its
  // opening wave `LAUNCH_RAMP_MS` (100ms) apart, so an immediate answer is
  // serialized by the ramp alone and a test would pass without any gate. A
  // real refusal takes 95-155s, far longer than the wave takes to launch.
  const SLOW_MS = 400
  const slow = () => new Promise((resolve) => setTimeout(resolve, SLOW_MS))
  const noAudioError = (failureClass: "content-specific" | "qualifying" | "unknown", summary: string) =>
    new GeminiNoAudioError(
      `Gemini TTS response did not include audio data. Response summary: ${summary}`,
      { failureClass, finishReasons: [] }
    )
  const geminiRequests = (answer: (requestNumber: number, textId: string) => Promise<unknown> | unknown) => {
    const sent: string[] = []
    const state = { sent, inFlight: 0, maxInFlight: 0 }
    generateSpeechFileMock.mockImplementation(async (options: {
      textId: string
      beforeProviderRequest?: () => Promise<void> | void
      onProviderAudio?: () => void
    }) => {
      await options.beforeProviderRequest?.()
      sent.push(options.textId)
      state.inFlight++
      state.maxInFlight = Math.max(state.maxInFlight, state.inFlight)
      try {
        await answer(sent.length, options.textId)
      } finally {
        state.inFlight--
      }
      options.onProviderAudio?.()
      return undefined
    })
    return state
  }
  const threeEntries = [
    { id: "pg001_t002", text: "Second sentence" },
    { id: "pg001_t003", text: "Third sentence" },
  ]
  const runGeminiSpeech = async (label: string, speechYaml: string, extraEntries = threeEntries) => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
${speechYaml}  providers:
    gemini:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, label, extraEntries)
    const events: ProgressEvent[] = []
    await createStageRunner().run(
      label,
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )
    const storage = createBookStorage(label, booksDir)
    try {
      const output = storage.getLatestNodeData("tts", "en")?.data as
        | { failed?: Array<{ textId: string; error: string; notAttempted?: boolean }> }
        | undefined
      return {
        events,
        failed: output?.failed ?? [],
        stepErrors: events.filter((event) => event.type === "step-error" && event.step === "tts"),
        messages: events
          .filter((event) => event.type === "step-progress" && event.step === "tts")
          .map((event) => (event as { message?: string }).message ?? ""),
      }
    } finally {
      storage.close()
    }
  }

  it("AC-2: probes before concurrent low-temperature Gemini work (AC-9: gates the per-entry path)", async () => {
    const seenWhileProbing: number[] = []
    const requests = geminiRequests(async (requestNumber) => {
      await slow()
      // What was in flight when the probe's answer arrived.
      if (requestNumber === 1) seenWhileProbing.push(requests.sent.length, requests.inFlight)
    })

    const run = await runGeminiSpeech("gemini-tts-probe", "  temperature: 0.4\n")

    // The probe was alone for the whole of its slow answer...
    expect(seenWhileProbing).toEqual([1, 1])
    // ...and once it returned audio the rest ran together.
    expect(requests.sent).toHaveLength(3)
    expect(requests.maxInFlight).toBe(2)
    expect(run.failed).toEqual([])
  })

  it("AC-9: without the known-risk configuration nothing is gated", async () => {
    const requests = geminiRequests(slow)

    await runGeminiSpeech("gemini-tts-no-gate", "  temperature: 0.5\n")

    expect(requests.sent).toHaveLength(3)
    expect(requests.maxInFlight).toBe(3)
  })

  // Gemini takes ~2.4 minutes to refuse a request at too low a temperature
  // (issue #846's own run logged 142794ms). Every item would independently pay
  // that to learn the same thing, so once the probe has qualified, the rest are
  // recorded as not attempted, with the probe's reason, instead of being sent.
  it("AC-2: reports failed and not-attempted entries apart", async () => {
    const requests = geminiRequests(async () => {
      await slow()
      throw noAudioError(
        "qualifying",
        "finishReason=OTHER. The configured temperature 0 is at or below 0.4, where Gemini's TTS models are reported to return no audio."
      )
    })

    const run = await runGeminiSpeech("gemini-tts-qualifying", "  temperature: 0\n")

    // Three entries, one request: no retry, and nothing sent after the stop.
    expect(requests.sent).toHaveLength(1)

    // One live error, not one per unsent entry. The cause is stated by the
    // probe; re-announcing it for every remaining entry would fire a toast, an
    // assertive screen-reader announcement and a TTS refetch per entry.
    expect(run.stepErrors).toHaveLength(1)
    expect(JSON.stringify(run.stepErrors)).toMatch(/finishReason=OTHER/)

    // The entry that was sent failed; the two that were not are recorded apart,
    // each with the probe's reason.
    expect(run.failed).toHaveLength(3)
    const sent = run.failed.filter((f) => !f.notAttempted)
    const unsent = run.failed.filter((f) => f.notAttempted)
    expect(sent.map((f) => f.textId)).toEqual([requests.sent[0]])
    expect(unsent).toHaveLength(2)
    expect(unsent.every((f) => /^Not attempted/.test(f.error) && /temperature 0 is at or below 0\.4/.test(f.error))).toBe(true)

    // The run's summary states the two counts separately.
    expect(run.messages).toContainEqual(expect.stringContaining("1 Gemini TTS item(s) failed."))
    expect(run.messages).toContainEqual(expect.stringContaining("2 Gemini TTS item(s) were not attempted"))
  })

  it("AC-9: an empty first item does not open the gate", async () => {
    // The first entry has nothing to say (or is served from a cache): it
    // completes without a provider request, so it is not the probe.
    const sent: string[] = []
    generateSpeechFileMock.mockImplementation(async (options: {
      textId: string
      beforeProviderRequest?: () => Promise<void> | void
    }) => {
      if (options.textId === "pg001_t001") return undefined
      await options.beforeProviderRequest?.()
      sent.push(options.textId)
      await slow()
      throw noAudioError("qualifying", "finishReason=OTHER")
    })

    const run = await runGeminiSpeech("gemini-tts-empty-first", "  temperature: 0\n")

    // The next entry that called the provider was the probe, and it stopped the run.
    expect(sent).toHaveLength(1)
    expect(run.failed.filter((f) => !f.notAttempted).map((f) => f.textId)).toEqual(sent)
    expect(run.failed.filter((f) => f.notAttempted)).toHaveLength(1)
    expect(run.failed.some((f) => f.textId === "pg001_t001")).toBe(false)
  })

  it("AC-9: leaves another provider and a secondary voice of another model concurrent", async () => {
    // Primary narrator: Gemini in the known-risk configuration. Secondary
    // narrator: OpenAI. The OpenAI requests are not gated: they are all sent
    // while the Gemini probe is still waiting, and after it stopped its key.
    const sent: Array<{ provider: string; textId: string }> = []
    let openAiSentWhileProbing = -1
    generateSpeechFileMock.mockImplementation(async (options: {
      textId: string
      provider: string
      beforeProviderRequest?: () => Promise<void> | void
    }) => {
      await options.beforeProviderRequest?.()
      sent.push({ provider: options.provider, textId: options.textId })
      if (options.provider !== "gemini") return undefined
      await new Promise((resolve) => setTimeout(resolve, 1200))
      openAiSentWhileProbing = sent.filter((item) => item.provider === "openai").length
      throw noAudioError("qualifying", "finishReason=OTHER")
    })

    const run = await runGeminiSpeech(
      "gemini-tts-other-provider",
      "  temperature: 0\n  secondary_voices:\n    en:\n      provider: openai\n      voice: alloy\n"
    )

    expect(sent.filter((item) => item.provider === "gemini")).toHaveLength(1)
    expect(sent.filter((item) => item.provider === "openai")).toHaveLength(3)
    expect(openAiSentWhileProbing).toBe(3)
    // Only Gemini's unsent entries are not attempted.
    expect(run.failed.filter((f) => f.notAttempted)).toHaveLength(2)
  })

  it("AC-10: a qualifying answer on a retry ends the round and stops the run", async () => {
    const requests = geminiRequests(async (requestNumber) => {
      if (requestNumber === 1) throw new Error("Gemini TTS request failed (503): The model is overloaded.")
      throw noAudioError("qualifying", "finishReason=OTHER")
    })

    const run = await runGeminiSpeech("gemini-tts-retry-qualifies", "  temperature: 0\n")

    // The probe: a 503, then its retry qualifies. Nothing else is sent.
    expect(requests.sent).toHaveLength(2)
    expect(new Set(requests.sent).size).toBe(1)
    expect(run.failed.filter((f) => f.notAttempted)).toHaveLength(2)
  })

  // A failure belongs to the request that failed. Once the setting that caused
  // it is undone, the recordings from before are current again: a run that
  // reuses them must not keep reporting the failed attempt.
  it("AC-2: a run that reuses an entry as current drops the failure an earlier run recorded for it", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    const writeConfig = (temperature?: number) => fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
${temperature === undefined ? "" : `  temperature: ${temperature}\n`}  providers:
    gemini:
      languages:
        - en
`
    )
    const label = "gemini-tts-failure-cleared"
    seedTextAndSpeechBook(booksDir, label, [{ id: "pg001_t002", text: "Second sentence" }])
    const synthesize = async (options: { bookDir: string; cacheDir: string; textId: string; text: string; language: string; voice: string; model: string; instructions: string; provider?: string }) => {
      const audioDir = path.join(options.bookDir, "audio", options.language)
      fs.mkdirSync(audioDir, { recursive: true })
      fs.writeFileSync(path.join(audioDir, `${options.textId}.wav`), Buffer.from("fake-audio"))
      const cacheKey = computeSpeechCacheKey({ text: stripEmojis(options.text).trim(), voice: options.voice, model: options.model, instructions: options.instructions, provider: options.provider })
      fs.mkdirSync(path.join(options.cacheDir, "tts"), { recursive: true })
      fs.writeFileSync(path.join(options.cacheDir, "tts", `${cacheKey}.wav`), Buffer.from("fake-audio"))
      return { textId: options.textId, language: options.language, fileName: `${options.textId}.wav`, voice: options.voice, model: options.model, cached: false, provider: options.provider ?? "gemini", voiceSlot: "primary" }
    }
    const noAudio = async () => {
      throw new Error("Gemini TTS response did not include audio data. Response summary: finishReason=OTHER. The configured temperature 0 is at or below 0.4, where Gemini's TTS models are reported to return no audio.")
    }
    const runner = createStageRunner()
    const run = () => runner.run(label, { booksDir, credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } }, promptsDir, configPath, fromStage: "translate", toStage: "speech" }, { emit: () => {} })
    const read = () => {
      const storage = createBookStorage(label, booksDir)
      try { return storage.getLatestNodeData("tts", "en")?.data as { entries: Array<{ textId: string }>; failed?: Array<{ textId: string }> } } finally { storage.close() }
    }

    writeConfig()
    generateSpeechFileMock.mockImplementation(synthesize)
    await run()
    const entryCount = read().entries.length
    expect(entryCount).toBeGreaterThan(1)
    expect(read().failed).toBeUndefined()

    writeConfig(0)
    generateSpeechFileMock.mockImplementation(noAudio)
    await run()
    expect(read().failed).toHaveLength(entryCount)
    expect(read().entries).toHaveLength(entryCount)

    writeConfig()
    generateSpeechFileMock.mockClear()
    await run()
    expect(generateSpeechFileMock).not.toHaveBeenCalled()
    expect(read().entries).toHaveLength(entryCount)
    expect(read().failed).toBeUndefined()
  })

  // A refusal about one sentence's content says nothing about the others, so
  // it fails only that sentence, also when the low-temperature warning applies:
  // the stop is read from the refusal, not from the setting.
  it("AC-3: continues after a content-specific failure", async () => {
    const requests = geminiRequests(async (requestNumber) => {
      await slow()
      if (requestNumber === 1) throw noAudioError("content-specific", "finishReason=SAFETY")
    })

    const run = await runGeminiSpeech("gemini-tts-content-block", "  temperature: 0\n")

    // All three sent, each once: the refusal is not retried, and the next
    // entry became the probe (AC-9: a blocked probe passes the probe on).
    expect(requests.sent).toHaveLength(3)
    expect(new Set(requests.sent).size).toBe(3)
    expect(run.failed.map((f) => f.textId)).toEqual([requests.sent[0]])
    expect(run.failed.some((f) => f.notAttempted)).toBe(false)
  })

  it("AC-3: a response with no reason does not stop the run", async () => {
    const requests = geminiRequests(async (requestNumber) => {
      if (requestNumber === 1) throw noAudioError("unknown", "candidates=0")
    })

    const run = await runGeminiSpeech("gemini-tts-no-reason", "  temperature: 0\n")

    // The unknown answer was retried for its own entry, and the others ran.
    expect(requests.sent).toHaveLength(4)
    expect(requests.sent[1]).toBe(requests.sent[0])
    expect(run.failed).toEqual([])
  })

  it("AC-3: a no-audio answer outside the known-risk configuration is retried and stops nothing", async () => {
    // The same text the provider adapter raises, re-thrown without its class.
    const requests = geminiRequests(async (requestNumber) => {
      if (requestNumber === 1) {
        throw new Error("Gemini TTS response did not include audio data. Response summary: finishReason=OTHER")
      }
    })

    const run = await runGeminiSpeech("gemini-tts-untyped", "")

    expect(requests.sent).toHaveLength(4)
    expect(run.failed).toEqual([])
  })

  it("AC-3: a later OTHER after a successful probe fails only its entry", async () => {
    const requests = geminiRequests(async (requestNumber) => {
      await slow()
      if (requestNumber === 2) throw noAudioError("qualifying", "finishReason=OTHER")
    })

    const run = await runGeminiSpeech("gemini-tts-later-other", "  temperature: 0.4\n")

    // Audio was produced with these settings in this run, so the later
    // qualifying answer fails its own entry and the run goes on.
    expect(requests.sent).toHaveLength(3)
    expect(run.failed.map((f) => f.textId)).toEqual([requests.sent[1]])
    expect(run.failed.some((f) => f.notAttempted)).toBe(false)
  })

  describe("OpenAI TTS transport failures (#1067)", () => {
    const spies: Array<{ mockRestore: () => void }> = []
    afterEach(() => { for (const spy of spies.splice(0)) spy.mockRestore() })
    const openAiConfig = `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: openai
`
    const setup = (label: string) => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
      const booksDir = path.join(tmpDir, "books")
      const promptsDir = path.join(tmpDir, "prompts")
      const configPath = path.join(tmpDir, "config.yaml")
      fs.mkdirSync(promptsDir, { recursive: true })
      for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
      fs.writeFileSync(configPath, openAiConfig)
      seedTextAndSpeechBook(booksDir, label)
      return { booksDir, promptsDir, configPath }
    }
    const run = (label: string, dirs: { booksDir: string; promptsDir: string; configPath: string }, events: ProgressEvent[]) =>
      createStageRunner().run(
        label,
        { ...dirs, credentials: { openai: { apiKey: "sk-test" } }, fromStage: "translate", toStage: "speech" },
        { emit: (event) => events.push(event) },
      )

    it("retries a dropped connection instead of losing the entry on its first attempt", async () => {
      const dirs = setup("openai-tts-dropped")
      spies.push(vi.spyOn(Math, "random").mockReturnValue(0)) // shortest jittered backoff
      spies.push(vi.spyOn(console, "warn").mockImplementation(() => {}))
      generateSpeechFileMock
        .mockRejectedValueOnce(new Error("fetch failed (UND_ERR_SOCKET: other side closed)"))
        .mockResolvedValueOnce(undefined)

      const events: ProgressEvent[] = []
      await run("openai-tts-dropped", dirs, events)

      expect(generateSpeechFileMock).toHaveBeenCalledTimes(2)
      expect(events.some((event) => event.type === "step-complete" && event.step === "tts")).toBe(true)
      // A recovered attempt is invisible: Studio raises its "pages failed in
      // Speech" toast, error sound and failed-stage state off `step-error`.
      expect(events.filter((event) => event.type === "step-error")).toEqual([])
      const storage = createBookStorage("openai-tts-dropped", dirs.booksDir)
      try {
        const ttsOutput = storage.getLatestNodeData("tts", "en")?.data as { failed?: unknown[] } | undefined
        expect(ttsOutput?.failed ?? []).toEqual([])
      } finally {
        storage.close()
      }
    })

    it("does not retry a permanent OpenAI error", async () => {
      const dirs = setup("openai-tts-permanent")
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
      spies.push(warn)
      generateSpeechFileMock.mockRejectedValueOnce(new Error("TTS request failed (400): Invalid voice"))

      await run("openai-tts-permanent", dirs, []).catch(() => {})

      expect(generateSpeechFileMock).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls.some((call) => String(call[0]).includes("OpenAI TTS"))).toBe(false)
    })
  })
  it("fails the speech step before any synthesis when a provider credential is missing", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: elevenlabs
  providers:
    elevenlabs:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, "elevenlabs-tts-missing-key")
    // The synthesizer factory falls back to the ambient key, so a developer
    // machine with one exported would otherwise pass the pre-flight.
    vi.stubEnv("ELEVENLABS_API_KEY", "")

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await expect(
      runner.run(
        "elevenlabs-tts-missing-key",
        {
          booksDir,
          credentials: { openai: { apiKey: "sk-test" } },
          promptsDir,
          configPath,
          fromStage: "translate",
          toStage: "speech",
        },
        { emit: (event) => events.push(event) }
      )
    ).rejects.toThrow(/Provider "elevenlabs" requires API key/)

    // The credential is checked once, before any item is admitted: no synthesis
    // is attempted and no per-item failure is logged.
    expect(generateSpeechFileMock).not.toHaveBeenCalled()
    const db = openBookDb(
      path.join(booksDir, "elevenlabs-tts-missing-key", "elevenlabs-tts-missing-key.db")
    )
    try {
      expect(db.all("SELECT request_id FROM llm_log WHERE step = 'tts'")).toHaveLength(0)
    } finally {
      db.close()
    }

    // The Speech view is driven by step-error, not by the rejection: assert the
    // step goes red carrying the provider message, so the user sees one
    // actionable error rather than a bare run failure with no step highlighted.
    const ttsErrors = events.filter(
      (event) => event.type === "step-error" && event.step === "tts"
    )
    expect(ttsErrors).toHaveLength(1)
    expect((ttsErrors[0] as { error: string }).error).toMatch(
      /Provider "elevenlabs" requires API key/
    )
  })

  it("fails fast when only the secondary narrator's provider credential is missing", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    // The primary narrator routes to OpenAI (key present); only the secondary
    // routes to ElevenLabs. A secondary voice carries its own provider, so
    // deriving the pre-flight set from the language's routing would miss it
    // entirely and fall back to one logged failure per item.
    writeSecondarySpeechConfig(configPath, {
      provider: "elevenlabs",
      voice: "Rachel",
    })
    seedTextAndSpeechBook(booksDir, "secondary-tts-missing-key")
    vi.stubEnv("ELEVENLABS_API_KEY", "")

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await expect(
      runner.run(
        "secondary-tts-missing-key",
        {
          booksDir,
          credentials: { openai: { apiKey: "sk-test" } },
          promptsDir,
          configPath,
          fromStage: "translate",
          toStage: "speech",
        },
        { emit: (event) => events.push(event) }
      )
    ).rejects.toThrow(/Provider "elevenlabs" requires API key/)

    // Nothing is synthesized — not even the primary voice, whose credential is
    // fine. One missing key fails the run before any item is admitted.
    expect(generateSpeechFileMock).not.toHaveBeenCalled()
    const db = openBookDb(
      path.join(booksDir, "secondary-tts-missing-key", "secondary-tts-missing-key.db")
    )
    try {
      expect(db.all("SELECT request_id FROM llm_log WHERE step = 'tts'")).toHaveLength(0)
    } finally {
      db.close()
    }
  })

  it("fails before any page-batched synthesis when the Gemini credential is missing", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    // batch_by_page routes page-scoped Gemini entries into pageGroups, which
    // deliberately skip the per-entry reuse check — so this is the path that
    // reaches the pre-flight via the pageGroups half of its provider set.
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
  batch_by_page: true
  providers:
    gemini:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, "gemini-batched-missing-key")
    vi.stubEnv("GEMINI_API_KEY", "")

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await expect(
      runner.run(
        "gemini-batched-missing-key",
        {
          booksDir,
          credentials: { openai: { apiKey: "sk-test" } },
          promptsDir,
          configPath,
          fromStage: "translate",
          toStage: "speech",
        },
        { emit: (event) => events.push(event) }
      )
    ).rejects.toThrow(/Provider "gemini" requires API key/)

    const db = openBookDb(
      path.join(booksDir, "gemini-batched-missing-key", "gemini-batched-missing-key.db")
    )
    try {
      expect(db.all("SELECT request_id FROM llm_log WHERE step = 'tts'")).toHaveLength(0)
    } finally {
      db.close()
    }
    expect(transcribeWithWhisperMock).not.toHaveBeenCalled()
  })

  it("AC-1: emits a live TTS error when a page-batched Gemini request returns no audio", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
  batch_by_page: true
  providers:
    gemini:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, "gemini-batched-no-audio", [
      { id: "pg001_t002", text: "Second sentence" },
      { id: "pg001_t003", text: "Third sentence" },
    ])
    // A refusal of this content: final on its first answer. (A bare `OTHER`
    // outside the known-risk configuration is unknown and would be retried.)
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ candidates: [{ finishReason: "SAFETY" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )
    vi.stubGlobal("fetch", fetchMock)

    const events: ProgressEvent[] = []
    try {
      await createStageRunner().run(
        "gemini-batched-no-audio",
        {
          booksDir,
          credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
          promptsDir,
          configPath,
          fromStage: "translate",
          toStage: "speech",
        },
        { emit: (event) => events.push(event) }
      )
    } finally {
      vi.unstubAllGlobals()
    }

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const ttsErrors = events.filter((event) =>
      event.type === "step-error" && event.step === "tts"
    )
    expect(ttsErrors).toHaveLength(1)
    expect(ttsErrors).toContainEqual(expect.objectContaining({
      type: "step-error",
      step: "tts",
      error: expect.stringContaining("finishReason=SAFETY"),
    }))
  })

  it("AC-9: gates the page-batched path", async () => {
    // Three entries, each longer than the cap, so the page travels as three
    // requests of one configuration.
    const long = (word: string) => Array.from({ length: 30 }, () => word).join(" ")
    const fetched: number[] = []
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      fetched.push(Date.now())
      await new Promise((resolve) => setTimeout(resolve, 400))
      return new Response(JSON.stringify({ candidates: [{ finishReason: "OTHER" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })
    vi.stubGlobal("fetch", fetchMock)

    let run: Awaited<ReturnType<typeof runGeminiSpeech>>
    try {
      run = await runGeminiSpeech(
        "gemini-batched-gate",
        "  batch_by_page: true\n  batch_max_chars: 120\n  temperature: 0\n",
        [
          { id: "pg001_t002", text: long("second") },
          { id: "pg001_t003", text: long("third") },
        ]
      )
    } finally {
      vi.unstubAllGlobals()
    }

    // One request, by the probe. The other chunks were never sent.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(run.failed.filter((f) => !f.notAttempted).length).toBeGreaterThan(0)
    expect(run.failed.filter((f) => f.notAttempted).length).toBeGreaterThan(0)
    expect(run.stepErrors).toHaveLength(1)
    expect(run.messages).toContainEqual(expect.stringContaining("were not attempted"))
  })

  // SPEC-0018 AC-4. A page request carries the whole page, but a run may be
  // asked for one entry of it; the others are there for context. When the
  // request fails, only the entry the run was asked for has failed. Marking the
  // neighbours failed too inflated the count and flagged audio that is fine.
  it("AC-4: a failed page request fails only the entries the run was asked to produce", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
  batch_by_page: true
  providers:
    gemini:
      languages:
        - en
`
    )
    const label = "gemini-batched-context-only"
    seedTextAndSpeechBook(booksDir, label, [
      { id: "pg001_t002", text: "Second sentence" },
      { id: "pg001_t003", text: "Third sentence" },
    ])
    // A refusal of this content: final on its first answer. (A bare `OTHER`
    // outside the known-risk configuration is unknown and would be retried.)
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ candidates: [{ finishReason: "SAFETY" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    )
    vi.stubGlobal("fetch", fetchMock)

    const events: ProgressEvent[] = []
    try {
      await createStageRunner().run(
        label,
        {
          booksDir,
          credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
          promptsDir,
          configPath,
          fromStage: "translate",
          toStage: "speech",
          outputScope: { selection: { ids: ["pg001_t002"] } },
        },
        { emit: (event) => events.push(event) }
      )
    } finally {
      vi.unstubAllGlobals()
    }

    // The page was sent once, whole.
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const storage = createBookStorage(label, booksDir)
    try {
      const output = storage.getLatestNodeData("tts", "en")?.data as { failed?: Array<{ textId: string }> } | undefined
      expect((output?.failed ?? []).map((item) => item.textId)).toEqual(["pg001_t002"])
    } finally {
      storage.close()
    }
    expect(events.filter((event) => event.type === "step-progress" && event.step === "tts").map((event) => (event as { message?: string }).message))
      .toContainEqual(expect.stringContaining("1 Gemini TTS item(s) failed"))
  })

  // A page can fail without the *request* failing: Gemini answers, but the
  // recording is too short to slice, so every entry comes back unaligned. Those
  // gaps are per-entry failures like any other, so the run summary that tells
  // the user where to fix them has to fire for them too — it used to be wired
  // only to request-level failures, leaving a slicing-only run with no pointer
  // to the Speech view at all.
  it("AC-6: points at the Speech view when unaligned slices are a page's only failure", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
  batch_by_page: true
  providers:
    gemini:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, "gemini-batched-unaligned", [
      { id: "pg001_t002", text: "Second sentence" },
      { id: "pg001_t003", text: "Third sentence" },
    ])

    // 0.05s of 24kHz mono 16-bit PCM — a real recording, so the call succeeds,
    // but shorter than MIN_TRANSCRIBABLE_SECONDS, so every slice of it is
    // unwritable and all three entries come back unaligned.
    const pcm = Buffer.alloc(Math.round(24_000 * 0.05) * 2)
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: "STOP",
              content: { parts: [{ inlineData: { data: pcm.toString("base64") } }] },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    )
    vi.stubGlobal("fetch", fetchMock)

    const events: ProgressEvent[] = []
    try {
      await createStageRunner().run(
        "gemini-batched-unaligned",
        {
          booksDir,
          credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
          promptsDir,
          configPath,
          fromStage: "translate",
          toStage: "speech",
        },
        { emit: (event) => events.push(event) }
      )
    } finally {
      vi.unstubAllGlobals()
    }

    // Gemini answered — this is a slicing failure, not a request failure.
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const summaries = events.filter(
      (event) =>
        event.type === "step-progress" &&
        event.step === "tts" &&
        /generated one by one from the Speech view/.test(event.message ?? "")
    )
    expect(summaries).toHaveLength(1)
    expect(summaries[0]).toMatchObject({ message: expect.stringContaining("3 Gemini TTS item(s)") })
  })

  it("does not require a credential when every entry is reused and there is no work", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: elevenlabs
  providers:
    elevenlabs:
      languages:
        - en
`
    )
    const label = "elevenlabs-tts-all-reused"
    seedTextAndSpeechBook(booksDir, label)

    // A manual recording with its audio file present is reusable outright, so
    // the entry never becomes a work item. With nothing to generate, the
    // pre-flight's provider set is empty and no synthesizer is built — a run
    // that needs no credential must not be failed by the fail-fast check.
    const bookDir = path.join(booksDir, label)
    const audioDir = path.join(bookDir, "audio", "en")
    fs.mkdirSync(audioDir, { recursive: true })
    fs.writeFileSync(path.join(audioDir, "pg001_t001.mp3"), Buffer.from("fake-audio"))
    const storage = createBookStorage(label, booksDir)
    try {
      storage.putNodeData("tts", "en", {
        entries: [
          {
            textId: "pg001_t001",
            language: "en",
            fileName: "pg001_t001.mp3",
            voice: "manual",
            model: "manual",
            cached: true,
            provider: "manual",
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      storage.close()
    }
    vi.stubEnv("ELEVENLABS_API_KEY", "")

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      label,
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )

    expect(generateSpeechFileMock).not.toHaveBeenCalled()
    expect(
      events.filter((event) => event.type === "step-error" && event.step === "tts")
    ).toHaveLength(0)
  })

  it("stops admitting TTS items and unwinds without step errors when the run is cancelled", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
concurrency: 1
speech:
  default_provider: gemini
  providers:
    gemini:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, "gemini-tts-cancel")
    // Second catalog entry so there is still work queued when the cancel lands.
    const seedStorage = createBookStorage("gemini-tts-cancel", booksDir)
    try {
      seedStorage.putNodeData("text-catalog", "book", {
        entries: [
          { id: "pg001_t001", text: "Hello world" },
          { id: "pg001_t002", text: "Second entry" },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      seedStorage.putNodeData("core-tts-catalog", "en", {
        language: "en",
        entries: [
          readyCoreTtsEntry("pg001_t001", "Hello world"),
          readyCoreTtsEntry("pg001_t002", "Second entry"),
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      seedStorage.close()
    }

    const controller = new AbortController()
    generateSpeechFileMock.mockImplementation(async () => {
      controller.abort()
      return undefined
    })

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await expect(
      runner.run(
        "gemini-tts-cancel",
        {
          booksDir,
          credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
          promptsDir,
          configPath,
          fromStage: "speech",
          toStage: "speech",
          signal: controller.signal,
        },
        { emit: (event) => events.push(event) }
      )
    ).rejects.toThrow("Run cancelled")

    // The second item must never start once the cancel has landed.
    expect(generateSpeechFileMock).toHaveBeenCalledTimes(1)
    // A cancel is not a failure: no step-error, and no partial tts output committed.
    expect(events.some((event) => event.type === "step-error")).toBe(false)
    const storage = createBookStorage("gemini-tts-cancel", booksDir)
    try {
      expect(storage.getLatestNodeData("tts", "en")).toBeFalsy()
      const ttsStep = storage.getStepRuns().find((step) => step.step === "tts")
      expect(ttsStep?.status).not.toBe("error")
    } finally {
      storage.close()
    }
  })

  it("stores word timestamps for generated speech files", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)
    seedTextAndSpeechBook(booksDir, "speech-word-timestamps")
    fs.writeFileSync(
      path.join(booksDir, "speech-word-timestamps", "config.yaml"),
      "speech:\n  word_highlighting: true\n",
    )

    generateSpeechFileMock.mockImplementation(async (options: {
      bookDir: string
      textId: string
      language: string
      voice: string
      model: string
      provider?: string
    }) => {
      const audioDir = path.join(options.bookDir, "audio", options.language)
      fs.mkdirSync(audioDir, { recursive: true })
      const fileName = `${options.textId}.mp3`
      fs.writeFileSync(path.join(audioDir, fileName), Buffer.from("fake-audio"))
      return {
        textId: options.textId,
        language: options.language,
        fileName,
        voice: options.voice,
        model: options.model,
        cached: false,
        provider: options.provider ?? "openai",
      }
    })

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      "speech-word-timestamps",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )

    expect(
      events.some(
        (event) => event.type === "step-complete" && event.step === "tts"
      )
    ).toBe(true)
    expect(transcribeWithWhisperMock).toHaveBeenCalledTimes(1)
    expect(transcribeWithWhisperMock).toHaveBeenCalledWith(
      expect.any(Buffer),
      "pg001_t001.mp3",
      "sk-test",
      "en",
      "Hello world",
    )

    const storage = createBookStorage("speech-word-timestamps", booksDir)
    try {
      const row = storage.getLatestNodeData("tts-timestamps", "en")
      expect(row).not.toBeNull()
      expect(
        (row?.data as {
          entries: Record<string, { words: Array<{ word: string; start: number; end: number }> }>
        }).entries.pg001_t001.words
      ).toEqual([
        { word: "Hello", start: 0, end: 0.45 },
        { word: "world", start: 0.45, end: 0.9 },
      ])
    } finally {
      storage.close()
    }
  })

  it("records word timestamp failures and completes the step with gaps", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)
    seedTextAndSpeechBook(booksDir, "speech-word-timestamps-fail")
    fs.writeFileSync(
      path.join(booksDir, "speech-word-timestamps-fail", "config.yaml"),
      "speech:\n  word_highlighting: true\n",
    )

    generateSpeechFileMock.mockImplementation(async (options: {
      bookDir: string
      textId: string
      language: string
      voice: string
      model: string
      provider?: string
    }) => {
      const audioDir = path.join(options.bookDir, "audio", options.language)
      fs.mkdirSync(audioDir, { recursive: true })
      const fileName = `${options.textId}.mp3`
      fs.writeFileSync(path.join(audioDir, fileName), Buffer.from("fake-audio"))
      return {
        textId: options.textId,
        language: options.language,
        fileName,
        voice: options.voice,
        model: options.model,
        cached: false,
        provider: options.provider ?? "openai",
      }
    })
    // Whisper rejects this item — it must not fail the whole step.
    transcribeWithWhisperMock.mockRejectedValue(new Error("audio_too_short"))

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      "speech-word-timestamps-fail",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )

    // The step completes with gaps rather than erroring, so the Speech view
    // renders (instead of stranding the user on the landing page).
    expect(
      events.some(
        (event) => event.type === "step-error" && event.step === "word-timestamps"
      )
    ).toBe(false)
    expect(
      events.some(
        (event) => event.type === "step-complete" && event.step === "word-timestamps"
      )
    ).toBe(true)

    // The failure is persisted so the Speech view can mark it for pruning.
    const storage = createBookStorage("speech-word-timestamps-fail", booksDir)
    try {
      const row = storage.getLatestNodeData("tts-timestamps", "en")
      expect(row).not.toBeNull()
      const data = row?.data as {
        entries: Record<string, unknown>
        failed?: Array<{ textId: string; error: string }>
      }
      expect(data.entries.pg001_t001).toBeUndefined()
      expect(data.failed).toEqual([
        { textId: "pg001_t001", error: expect.stringContaining("audio_too_short"), voiceSlot: "primary" },
      ])
    } finally {
      storage.close()
    }
  })

  it("marks an empty page-batched slice as failed without calling Whisper", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)
    seedTextAndSpeechBook(booksDir, "speech-empty-slice")
    fs.writeFileSync(
      path.join(booksDir, "speech-empty-slice", "config.yaml"),
      "speech:\n  word_highlighting: true\n",
    )

    // A canonical 44-byte PCM WAV header with a zero-length data chunk — exactly
    // what page-batched slicing writes for an entry that wasn't spoken (e.g. a
    // bare page number).
    const emptyWav = (): Buffer => {
      const buf = Buffer.alloc(44)
      buf.write("RIFF", 0)
      buf.writeUInt32LE(36, 4)
      buf.write("WAVE", 8)
      buf.write("fmt ", 12)
      buf.writeUInt32LE(16, 16)
      buf.writeUInt16LE(1, 20) // PCM
      buf.writeUInt16LE(1, 22) // mono
      buf.writeUInt32LE(24000, 24)
      buf.writeUInt32LE(48000, 28)
      buf.writeUInt16LE(2, 32)
      buf.writeUInt16LE(16, 34)
      buf.write("data", 36)
      buf.writeUInt32LE(0, 40) // zero samples
      return buf
    }

    generateSpeechFileMock.mockImplementation(async (options: {
      bookDir: string
      textId: string
      language: string
      voice: string
      model: string
      provider?: string
    }) => {
      const audioDir = path.join(options.bookDir, "audio", options.language)
      fs.mkdirSync(audioDir, { recursive: true })
      const fileName = `${options.textId}.wav`
      fs.writeFileSync(path.join(audioDir, fileName), emptyWav())
      return {
        textId: options.textId,
        language: options.language,
        fileName,
        voice: options.voice,
        model: options.model,
        cached: false,
        provider: options.provider ?? "gemini",
      }
    })

    const runner = createStageRunner()
    await runner.run(
      "speech-empty-slice",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} }
    )

    // The empty slice is caught up front — no doomed transcription call.
    expect(transcribeWithWhisperMock).not.toHaveBeenCalled()

    const storage = createBookStorage("speech-empty-slice", booksDir)
    try {
      const row = storage.getLatestNodeData("tts-timestamps", "en")
      const data = row?.data as {
        failed?: Array<{ textId: string; error: string }>
      }
      expect(data.failed).toEqual([
        { textId: "pg001_t001", error: expect.stringContaining("empty"), voiceSlot: "primary" },
      ])
    } finally {
      storage.close()
    }
  })

  it("skips word timestamp generation when speech.word_highlighting is false", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeBaseConfig(configPath)
    seedTextAndSpeechBook(booksDir, "speech-word-highlight-disabled")
    fs.writeFileSync(
      path.join(booksDir, "speech-word-highlight-disabled", "config.yaml"),
      "speech:\n  word_highlighting: false\n",
    )
    const seededStorage = createBookStorage("speech-word-highlight-disabled", booksDir)
    try {
      seededStorage.putNodeData("tts-timestamps", "en", {
        entries: {
          pg001_t001: {
            textId: "pg001_t001",
            language: "en",
            duration: 0.9,
            words: [
              { word: "stale", start: 0, end: 0.9 },
            ],
          },
        },
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      seededStorage.close()
    }

    generateSpeechFileMock.mockImplementation(async (options: {
      bookDir: string
      textId: string
      language: string
      voice: string
      model: string
      provider?: string
    }) => {
      const audioDir = path.join(options.bookDir, "audio", options.language)
      fs.mkdirSync(audioDir, { recursive: true })
      const fileName = `${options.textId}.mp3`
      fs.writeFileSync(path.join(audioDir, fileName), Buffer.from("fake-audio"))
      return {
        textId: options.textId,
        language: options.language,
        fileName,
        voice: options.voice,
        model: options.model,
        cached: false,
        provider: options.provider ?? "openai",
      }
    })

    const runner = createStageRunner()
    await runner.run(
      "speech-word-highlight-disabled",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} }
    )

    expect(transcribeWithWhisperMock).not.toHaveBeenCalled()

    const storage = createBookStorage("speech-word-highlight-disabled", booksDir)
    try {
      const row = storage.getLatestNodeData("tts-timestamps", "en")
      expect(row).not.toBeNull()
      // Timings for different bytes leave the active manifest, but remain in history.
      const entries = (row?.data as {
        entries: Record<string, { words: Array<{ word: string; start: number; end: number }> }>
      }).entries
      expect(entries.pg001_t001).toBeUndefined()
      expect(storage.getAllNodeVersions("tts-timestamps", "en")[0].data).toMatchObject({ entries: { pg001_t001: { words: [{ word: "stale", start: 0, end: 0.9 }] } } })
    } finally {
      storage.close()
    }
  })

  it("skips word timestamps without an OpenAI key and drops the ones for regenerated audio", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
`
    )
    const label = "speech-word-highlight-no-openai-key"
    seedTextAndSpeechBook(booksDir, label)
    fs.writeFileSync(
      path.join(booksDir, label, "config.yaml"),
      "speech:\n  word_highlighting: true\n",
    )
    const seededStorage = createBookStorage(label, booksDir)
    try {
      seededStorage.putNodeData("tts-timestamps", "en", {
        entries: {
          pg001_t001: {
            textId: "pg001_t001",
            language: "en",
            duration: 0.9,
            words: [{ word: "earlier", start: 0, end: 0.9 }],
          },
        },
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      seededStorage.close()
    }
    vi.stubEnv("OPENAI_API_KEY", "")

    generateSpeechFileMock.mockImplementation(async (options: {
      bookDir: string
      textId: string
      language: string
      voice: string
      model: string
      provider?: string
    }) => {
      const audioDir = path.join(options.bookDir, "audio", options.language)
      fs.mkdirSync(audioDir, { recursive: true })
      const fileName = `${options.textId}.wav`
      fs.writeFileSync(path.join(audioDir, fileName), Buffer.from("fake-audio"))
      return {
        textId: options.textId,
        language: options.language,
        fileName,
        voice: options.voice,
        model: options.model,
        cached: false,
        provider: options.provider ?? "gemini",
      }
    })

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      label,
      {
        booksDir,
        credentials: { gemini: { apiKey: "gm-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )

    expect(generateSpeechFileMock).toHaveBeenCalled()
    expect(transcribeWithWhisperMock).not.toHaveBeenCalled()
    expect(
      events.some((event) => event.type === "step-complete" && event.step === "tts")
    ).toBe(true)
    expect(
      events.some((event) => event.type === "step-skip" && event.step === "word-timestamps")
    ).toBe(true)
    expect(
      events.some((event) => event.type === "step-complete" && event.step === "word-timestamps")
    ).toBe(false)

    const storage = createBookStorage(label, booksDir)
    try {
      // The audio was regenerated (fresh Gemini synthesis, nothing reused) and
      // could not be re-transcribed, so the seeded timestamps no longer match
      // it. With word_highlighting still on, the preview would serve them, so
      // the run drops them instead of leaving an empty "complete" version.
      const row = storage.getLatestNodeData("tts-timestamps", "en")
      expect(row).not.toBeNull()
      const entries = (row?.data as { entries: Record<string, unknown> }).entries
      expect(entries.pg001_t001).toBeUndefined()
    } finally {
      storage.close()
    }
  })

  it("keeps word timestamps without an OpenAI key when the audio is reused unchanged", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
`
    )
    const label = "speech-word-highlight-no-openai-key-reused"
    seedTextAndSpeechBook(booksDir, label)
    fs.writeFileSync(
      path.join(booksDir, label, "config.yaml"),
      "speech:\n  word_highlighting: true\n",
    )
    // A manual recording with its audio file on disk is reused as-is, so the
    // audio the stored timestamps describe is exactly what the reader plays.
    const audioDir = path.join(booksDir, label, "audio", "en")
    fs.mkdirSync(audioDir, { recursive: true })
    fs.writeFileSync(path.join(audioDir, "pg001_t001.mp3"), Buffer.from("fake-audio"))
    const seededStorage = createBookStorage(label, booksDir)
    try {
      seededStorage.putNodeData("tts", "en", {
        entries: [
          {
            textId: "pg001_t001",
            language: "en",
            fileName: "pg001_t001.mp3",
            voice: "manual",
            model: "manual",
            cached: true,
            provider: "manual",
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      seededStorage.putNodeData("tts-timestamps", "en", {
        entries: {
          pg001_t001: {
            textId: "pg001_t001",
            language: "en",
            duration: 0.9,
            words: [{ word: "kept", start: 0, end: 0.9 }],
          },
        },
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      seededStorage.close()
    }
    vi.stubEnv("OPENAI_API_KEY", "")

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      label,
      {
        booksDir,
        credentials: { gemini: { apiKey: "gm-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )

    expect(generateSpeechFileMock).not.toHaveBeenCalled()
    expect(transcribeWithWhisperMock).not.toHaveBeenCalled()
    expect(
      events.some((event) => event.type === "step-skip" && event.step === "word-timestamps")
    ).toBe(true)

    const storage = createBookStorage(label, booksDir)
    try {
      const entries = (storage.getLatestNodeData("tts-timestamps", "en")?.data as {
        entries: Record<string, { words: Array<{ word: string; start: number; end: number }> }>
      }).entries
      expect(entries.pg001_t001?.words).toEqual([{ word: "kept", start: 0, end: 0.9 }])
    } finally {
      storage.close()
    }
  })

  it("generates independent primary and secondary profiles with different providers", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeSecondarySpeechConfig(configPath, {
      provider: "gemini",
      model: "gemini-2.5-flash-preview-tts",
      voice: "Puck",
      label: "Alt Narrator",
    })
    fs.mkdirSync(path.join(tmpDir, "config"), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, "config", "voices.yaml"),
      `openai:
  en:
    primary:
      voice: alloy
      label: Narrator

`
    )
    seedTextAndSpeechBook(booksDir, "speech-dual-voice")

    generateSpeechFileMock.mockImplementation(async (options: {
      bookDir: string
      textId: string
      language: string
      voice: string
      voiceSlot?: string
      voiceLabel?: string
      model: string
      provider?: string
    }) => {
      const audioDir = path.join(options.bookDir, "audio", options.language)
      fs.mkdirSync(audioDir, { recursive: true })
      const slot = options.voiceSlot ?? "primary"
      const fileName = slot === "secondary" ? `${options.textId}--secondary.mp3` : `${options.textId}.mp3`
      fs.writeFileSync(path.join(audioDir, fileName), Buffer.from("fake-audio"))
      return {
        textId: options.textId,
        language: options.language,
        fileName,
        voice: options.voice,
        model: options.model,
        cached: false,
        provider: options.provider ?? "openai",
        voiceSlot: slot,
        ...(options.voiceLabel ? { voiceLabel: options.voiceLabel } : {}),
      }
    })

    const events: ProgressEvent[] = []
    const runner = createStageRunner()
    await runner.run(
      "speech-dual-voice",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: (event) => events.push(event) }
    )

    expect(
      events.some((event) => event.type === "step-complete" && event.step === "tts")
    ).toBe(true)
    // One call per configured slot for the single entry.
    expect(generateSpeechFileMock).toHaveBeenCalledTimes(2)
    expect(generateSpeechFileMock).toHaveBeenCalledWith(
      expect.objectContaining({ voice: "alloy", voiceSlot: "primary", voiceLabel: "Narrator" })
    )
    expect(generateSpeechFileMock).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "gemini",
        model: "gemini-2.5-flash-preview-tts",
        voice: "Puck",
        voiceSlot: "secondary",
        voiceLabel: "Alt Narrator",
      })
    )

    const storage = createBookStorage("speech-dual-voice", booksDir)
    try {
      const ttsOutput = storage.getLatestNodeData("tts", "en")?.data as {
        entries: Record<string, { fileName: string; voiceSlot?: string; voiceLabel?: string }>
      }
      const variants = Object.values(ttsOutput.entries).filter(
        (entry) => entry.fileName.startsWith("pg001_t001")
      )
      expect(variants).toHaveLength(2)
      expect(variants.map((entry) => entry.voiceSlot).sort()).toEqual(["primary", "secondary"])
      const primary = variants.find((entry) => entry.voiceSlot === "primary")
      const secondary = variants.find((entry) => entry.voiceSlot === "secondary")
      expect(primary?.fileName).toBe("pg001_t001.mp3")
      expect(secondary?.fileName).toBe("pg001_t001--secondary.mp3")
      expect(primary?.voiceLabel).toBe("Narrator")
      expect(secondary?.voiceLabel).toBe("Alt Narrator")
    } finally {
      storage.close()
    }
  })

  it("reuses cached primary/secondary variants independently across reruns", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    writeSecondarySpeechConfig(configPath, {
      provider: "openai",
      voice: "shimmer",
      label: "Alt One",
    })
    fs.mkdirSync(path.join(tmpDir, "config"), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, "config", "voices.yaml"),
      `openai:
  en:
    primary:
      voice: alloy

`
    )
    seedTextAndSpeechBook(booksDir, "speech-dual-voice-rerun")

    // Mirrors the real generateSpeechFile contract closely enough for the
    // reuse check: it writes the output audio AND a cache entry keyed the
    // same way canReuseSpeechEntry computes it, so a rerun can genuinely
    // exercise the cache-hit path per slot.
    generateSpeechFileMock.mockImplementation(async (options: {
      bookDir: string
      cacheDir: string
      textId: string
      text: string
      language: string
      voice: string
      voiceSlot?: string
      model: string
      instructions: string
      provider?: string
      voiceLabel?: string
    }) => {
      const audioDir = path.join(options.bookDir, "audio", options.language)
      fs.mkdirSync(audioDir, { recursive: true })
      const slot = options.voiceSlot ?? "primary"
      const fileName = slot === "secondary" ? `${options.textId}--secondary.mp3` : `${options.textId}.mp3`
      fs.writeFileSync(path.join(audioDir, fileName), Buffer.from("fake-audio"))

      const cacheKey = computeSpeechCacheKey({
        text: stripEmojis(options.text).trim(),
        voice: options.voice,
        model: options.model,
        instructions: options.instructions,
        provider: options.provider,
      })
      const cacheDir = path.join(options.cacheDir, "tts")
      fs.mkdirSync(cacheDir, { recursive: true })
      fs.writeFileSync(path.join(cacheDir, `${cacheKey}.mp3`), Buffer.from("fake-audio"))

      return {
        textId: options.textId,
        language: options.language,
        fileName,
        voice: options.voice,
        model: options.model,
        cached: false,
        provider: options.provider ?? "openai",
        voiceSlot: slot,
        ...(options.voiceLabel ? { voiceLabel: options.voiceLabel } : {}),
      }
    })

    const runner = createStageRunner()
    await runner.run(
      "speech-dual-voice-rerun",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} }
    )
    expect(generateSpeechFileMock).toHaveBeenCalledTimes(2)

    // Rerun with no changes: both slots must be reused from cache, so
    // generateSpeechFile is not called again for either variant.
    generateSpeechFileMock.mockClear()
    await runner.run(
      "speech-dual-voice-rerun",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} }
    )
    expect(generateSpeechFileMock).not.toHaveBeenCalled()

    // A label-only change must keep both audio files cached while refreshing
    // the metadata used by Studio and exported narrator selectors.
    writeSecondarySpeechConfig(configPath, {
      provider: "openai",
      voice: "shimmer",
      label: "Alt Two",
    })
    await runner.run(
      "speech-dual-voice-rerun",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} },
    )
    expect(generateSpeechFileMock).not.toHaveBeenCalled()
    const storage = createBookStorage("speech-dual-voice-rerun", booksDir)
    try {
      const output = storage.getLatestNodeData("tts", "en")?.data as {
        entries: Array<{ voiceSlot?: string; voiceLabel?: string }>
      }
      expect(
        output.entries.find((entry) => entry.voiceSlot === "secondary")?.voiceLabel,
      ).toBe("Alt Two")
    } finally {
      storage.close()
    }

    // Now invalidate only the secondary voice's cache entry (e.g. its voice
    // config changed) — only the secondary slot should regenerate while the
    // primary variant is reused untouched.
    writeSecondarySpeechConfig(configPath, {
      provider: "openai",
      voice: "nova",
    })
    generateSpeechFileMock.mockClear()
    await runner.run(
      "speech-dual-voice-rerun",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} }
    )

    expect(generateSpeechFileMock).toHaveBeenCalledTimes(1)
    expect(generateSpeechFileMock).toHaveBeenCalledWith(
      expect.objectContaining({ voiceSlot: "secondary" })
    )

    // Finally, invalidate only the PRIMARY voice. Reused entries are collected
    // during the scan pass and regenerated ones after it, so the secondary is
    // now pushed first and push order is [secondary, primary]. The persisted
    // output must still lead with the primary voice — Studio reads the first
    // primary entry to describe the language, and a run in flight serves this
    // same data.
    fs.writeFileSync(
      path.join(tmpDir, "config", "voices.yaml"),
      `openai:
  en:
    primary:
      voice: onyx

`
    )
    generateSpeechFileMock.mockClear()
    await runner.run(
      "speech-dual-voice-rerun",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} }
    )

    expect(generateSpeechFileMock).toHaveBeenCalledTimes(1)
    expect(generateSpeechFileMock).toHaveBeenCalledWith(
      expect.objectContaining({ voiceSlot: "primary" })
    )
    const mixedRunStorage = createBookStorage("speech-dual-voice-rerun", booksDir)
    try {
      const output = mixedRunStorage.getLatestNodeData("tts", "en")?.data as {
        entries: Array<{ textId: string; voiceSlot?: string }>
      }
      expect(
        output.entries.map((entry) => [entry.textId, entry.voiceSlot ?? "primary"]),
      ).toEqual([
        ["pg001_t001", "primary"],
        ["pg001_t001", "secondary"],
      ])
    } finally {
      mixedRunStorage.close()
    }
  })

  it("refreshes the voice label of a reused manual-audio entry without regenerating", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
`,
    )
    // Primary maps to an OpenAI voice carrying a freshly renamed label.
    fs.mkdirSync(path.join(tmpDir, "config"), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, "config", "voices.yaml"),
      `openai:
  en:
    primary:
      voice: alloy
      label: Renamed Narrator
`,
    )
    seedTextAndSpeechBook(booksDir, "speech-manual-reuse-label")

    // A previously uploaded manual recording carrying a now-stale label, plus
    // its on-disk audio so the manual reuse guard (file existence) holds.
    const label = "speech-manual-reuse-label"
    const audioDir = path.join(booksDir, label, "audio", "en")
    fs.mkdirSync(audioDir, { recursive: true })
    fs.writeFileSync(path.join(audioDir, "pg001_t001.mp3"), Buffer.from("manual-audio"))
    const seedStorage = createBookStorage(label, booksDir)
    try {
      seedStorage.putNodeData("tts", "en", {
        entries: [
          {
            textId: "pg001_t001",
            language: "en",
            fileName: "pg001_t001.mp3",
            voice: "alloy",
            model: "gpt-4o-mini-tts",
            cached: true,
            provider: "manual",
            voiceSlot: "primary",
            voiceLabel: "Stale Label",
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      seedStorage.close()
    }

    const runner = createStageRunner()
    await runner.run(
      label,
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} }
    )

    // The manual recording is reused (never regenerated) but its persisted
    // label is refreshed from the currently resolved primary profile.
    expect(generateSpeechFileMock).not.toHaveBeenCalled()
    const storage = createBookStorage(label, booksDir)
    try {
      const ttsOutput = storage.getLatestNodeData("tts", "en")?.data as {
        entries: Record<string, { fileName: string; provider?: string; voiceLabel?: string }>
      }
      const entry = Object.values(ttsOutput.entries).find(
        (e) => e.fileName.startsWith("pg001_t001--"),
      )
      expect(entry?.provider).toBe("manual")
      expect(entry?.voiceLabel).toBe("Renamed Narrator")
    } finally {
      storage.close()
    }
  })

  /**
   * A rerun that re-sections a page re-mints its ids densely, so
   * `pg001_sec001_ans_a` can come back naming a different activity answer. The
   * `tts` manifest survives that rerun (`getStageRerunClearNodes` preserves it
   * whenever Speech is in range) and `canReuseSpeechEntry` accepts a manual
   * entry on file existence alone — never comparing the text — so without
   * retirement the old recording is served for the new answer.
   */
  function seedRetiredAnswerRecording(booksDir: string, label: string): string {
    seedTextAndSpeechBook(booksDir, label)
    const audioDir = path.join(booksDir, label, "audio", "en")
    fs.mkdirSync(audioDir, { recursive: true })
    fs.writeFileSync(path.join(audioDir, "pg001_sec001_ans_a.mp3"), Buffer.from("old-recording"))

    const storage = createBookStorage(label, booksDir)
    try {
      // The re-minted `_sec001` now names a *different* activity answer. Seeded
      // through rendering + sectioning rather than straight onto the catalog,
      // because the catalog steps rebuild themselves from these on every run.
      storage.putNodeData("page-sectioning", "pg001", {
        reasoning: "re-sectioned",
        sections: [
          {
            sectionId: "pg001_sec001",
            sectionType: "activity",
            backgroundColor: "#ffffff",
            textColor: "#000000",
            pageNumber: 1,
            isPruned: false,
            nodes: [
              { nodeId: "pg001_n0001", isPruned: false, role: "text", text: "Question" },
            ],
          },
        ],
      })
      storage.putNodeData("web-rendering", "pg001", {
        sections: [
          {
            sectionId: "pg001_sec001",
            sectionIndex: 0,
            sectionType: "activity",
            reasoning: "",
            html: '<p data-id="pg001_t001">Hello world</p>',
            activityAnswers: { a: "New answer" },
          },
        ],
      })
      storage.putNodeData("text-catalog", "book", {
        entries: [
          { id: "pg001_t001", text: "Hello world" },
          { id: "pg001_sec001_ans_a", text: "New answer" },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      storage.putNodeData("core-tts-catalog", "en", {
        language: "en",
        generatedAt: "2026-01-01T00:00:00.000Z",
        entries: [
          readyCoreTtsEntry("pg001_t001", "Hello world"),
          readyCoreTtsEntry("pg001_sec001_ans_a", "New answer"),
        ],
      })
      storage.putNodeData("tts", "en", {
        entries: [
          {
            textId: "pg001_sec001_ans_a",
            language: "en",
            fileName: "pg001_sec001_ans_a.mp3",
            voice: "uploaded",
            model: "uploaded",
            cached: false,
            provider: "manual",
            voiceSlot: "primary",
          },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
    } finally {
      storage.close()
    }
    return audioDir
  }

  function writeSpeechConfig(tmpDir: string, configPath: string): void {
    fs.mkdirSync(path.join(tmpDir, "prompts"), { recursive: true })
    fs.writeFileSync(path.join(tmpDir, "prompts", "core_tts_preparation.liquid"), "Test prompt")
    fs.mkdirSync(path.join(tmpDir, "prompts"), { recursive: true })
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
`,
    )
  }

  it("regenerates a manual recording whose section id was retired", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    writeSpeechConfig(tmpDir, configPath)
    const label = "speech-retired-answer"
    seedRetiredAnswerRecording(booksDir, label)

    // What the rerun's beforeRun does before clearing the sectioning history.
    const retireStorage = createBookStorage(label, booksDir)
    try {
      const retired = retireSectionIds(retireStorage, ["pg001_sec001"])
      expect(retired.detachedRecordings).toHaveLength(1)
    } finally {
      retireStorage.close()
    }

    generateSpeechFileMock.mockClear()
    // The suite default resolves `undefined` ("no audio produced"), which would
    // leave no entry at all and make the assertions below vacuous. Return a real
    // generated entry so "replaced by a generated one" is actually observable.
    generateSpeechFileMock.mockImplementation(
      async ({ textId, language, voice, model }: {
        textId: string
        language: string
        voice: string
        model: string
      }) => ({
        textId,
        language,
        fileName: `${textId}.mp3`,
        voice,
        model,
        cached: false,
        provider: "openai",
        voiceSlot: "primary",
      })
    )
    const runner = createStageRunner()
    await runner.run(
      label,
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} }
    )

    // Generated from the answer the id now names, not reused from the old one.
    expect(generateSpeechFileMock).toHaveBeenCalledWith(
      expect.objectContaining({ textId: "pg001_sec001_ans_a", text: "New answer" })
    )
    const storage = createBookStorage(label, booksDir)
    try {
      const output = storage.getLatestNodeData("tts", "en")?.data as {
        entries: Array<{ textId: string; provider?: string }>
      }
      const entry = output.entries.find((e) => e.textId === "pg001_sec001_ans_a")
      expect(entry).toBeDefined()
      expect(entry?.provider).toBe("openai")
    } finally {
      storage.close()
    }
    // Note: retirement itself does no file I/O. Preserving the upload from the
    // regeneration that reuses its filename is `preserveDetachedRecordings`' job on
    // the rerun path, covered in `stages.test.ts` — asserting the file here
    // would only be testing that this mock does not write to disk.
  })

  it("reuses a manual recording when no section id was retired", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    writeSpeechConfig(tmpDir, configPath)
    const label = "speech-kept-answer"
    seedRetiredAnswerRecording(booksDir, label)

    // The control: identical state, no retirement. An ordinary rerun must not
    // throw away a recording that still describes its own section.
    generateSpeechFileMock.mockClear()
    const runner = createStageRunner()
    await runner.run(
      label,
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "translate",
        toStage: "speech",
      },
      { emit: () => {} }
    )

    expect(generateSpeechFileMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ textId: "pg001_sec001_ans_a" })
    )
    const storage = createBookStorage(label, booksDir)
    try {
      const output = storage.getLatestNodeData("tts", "en")?.data as {
        entries: Array<{ textId: string; fileName: string; provider?: string }>
      }
      const entry = output.entries.find((e) => e.textId === "pg001_sec001_ans_a")
      expect(entry?.provider).toBe("manual")
      expect(entry?.fileName).toMatch(/^pg001_sec001_ans_a--[a-f0-9]{64}\.mp3$/)
      expect(fs.readFileSync(path.join(booksDir, "speech-kept-answer", "audio", "en", entry!.fileName), "utf8")).toBe("old-recording")
    } finally {
      storage.close()
    }
  })

  it("excludes non-speakable page content before planning provider work", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-tts-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
  batch_by_page: true
  providers:
    gemini:
      languages:
        - en
`
    )
    seedTextAndSpeechBook(booksDir, "gemini-page-batch-skip")

    // Replace the seeded entry with punctuation only. generatePageSpeechFiles
    // filters it out and returns [] without ever reaching the provider, which
    // is the row that used to be logged as an ordinary success.
    const seed = createBookStorage("gemini-page-batch-skip", booksDir)
    try {
      seed.putNodeData("web-rendering", "pg001", { sections: [{ sectionIndex: 0, sectionId: "pg001_sec001", sectionType: "text", reasoning: "", html: '<p data-id="pg001_t001">—</p>' }] })
      seed.putNodeData("text-catalog", "book", {
        entries: [{ id: "pg001_t001", text: "—" }],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      seed.putNodeData("core-tts-catalog", "en", {
        language: "en",
        generatedAt: "2026-01-01T00:00:00.000Z",
        entries: [readyCoreTtsEntry("pg001_t001", "—")],
      })
    } finally {
      seed.close()
    }

    const runner = createStageRunner()
    await runner.run(
      "gemini-page-batch-skip",
      {
        booksDir,
        credentials: { openai: { apiKey: "sk-test" }, gemini: { apiKey: "gm-test" } },
        promptsDir,
        configPath,
        fromStage: "speech",
        toStage: "speech",
      },
      { emit: () => {} }
    )

    const db = openBookDb(
      path.join(booksDir, "gemini-page-batch-skip", "gemini-page-batch-skip.db")
    )
    try {
      const rows = db.all("SELECT data FROM llm_log WHERE step = 'tts'") as {
        data: string
      }[]
      // The catalog now excludes non-speakable text before provider planning.
      // No request or synthetic successful-provider record is created.
      expect(rows).toEqual([])
    } finally {
      db.close()
    }
  })
})

describe("processWithConcurrency launch ramp", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("staggers the opening wave by rampMs (one launch per interval)", async () => {
    vi.useFakeTimers()
    const started: number[] = []
    // 4 items, concurrency 4 → whole wave would fire at once without a ramp.
    const done = processWithConcurrency(
      [0, 1, 2, 3],
      4,
      async (i) => {
        started.push(i)
      },
      { rampMs: 100 }
    )

    // Synchronously, only the first item has launched; the loop is parked at the
    // ramp sleep before launching #2.
    expect(started).toEqual([0])
    await vi.advanceTimersByTimeAsync(100)
    expect(started).toEqual([0, 1])
    await vi.advanceTimersByTimeAsync(100)
    expect(started).toEqual([0, 1, 2])
    await vi.advanceTimersByTimeAsync(100)
    expect(started).toEqual([0, 1, 2, 3])
    await done
  })

  it("does not ramp once the pool is full (steady state) or at concurrency 1", async () => {
    vi.useFakeTimers()
    const started: number[] = []
    let resolved = false
    // concurrency 1 → pool is full after the first launch, so the ramp guard
    // (launched < concurrency) never fires. The run completes with only
    // microtask flushing — no timers to advance.
    processWithConcurrency(
      [0, 1, 2],
      1,
      async (i) => {
        started.push(i)
      },
      { rampMs: 100 }
    ).then(() => {
      resolved = true
    })

    await vi.advanceTimersByTimeAsync(0)
    expect(started).toEqual([0, 1, 2])
    expect(resolved).toBe(true)
  })

  it("aborts promptly during the ramp instead of waiting it out", async () => {
    vi.useFakeTimers()
    const controller = new AbortController()
    const started: number[] = []
    const done = processWithConcurrency(
      [0, 1, 2, 3],
      4,
      async (i) => {
        started.push(i)
      },
      { rampMs: 100, runSignal: controller.signal }
    )

    expect(started).toEqual([0]) // parked at the ramp sleep before #2
    controller.abort()
    await expect(done).rejects.toBeInstanceOf(RunCancelledError)
    // The remaining wave never launched — no need to advance the ramp timer.
    expect(started).toEqual([0])
  })
})

describe("createStageRunner element-audio TTS", () => {
  let tmpDir = ""

  afterEach(() => {
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
      tmpDir = ""
    }
  })

  it("AC-17/21: generates authored audio and skips a legacy _audio caption", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-runner-element-audio-"))
    const booksDir = path.join(tmpDir, "books")
    const promptsDir = path.join(tmpDir, "prompts")
    const configPath = path.join(tmpDir, "config.yaml")
    fs.mkdirSync(promptsDir, { recursive: true })
    for (const name of ["image_captioning", "translation", "core_tts_preparation", "easy_read"]) fs.writeFileSync(path.join(promptsDir, `${name}.liquid`), "Test prompt")
    fs.writeFileSync(
      configPath,
      `role_types:
  section_text: Main body text
structure_types:
  paragraph: Paragraph
speech:
  default_provider: gemini
  providers:
    gemini:
      languages:
        - en
  excluded_categories:
    - captions
`,
    )
    seedTextAndSpeechBook(booksDir, "element-audio-tts")

    const storage = createBookStorage("element-audio-tts", booksDir)
    try {
      storage.putNodeData("element-audio", "pg001", {
        entries: [{ nodeId: "pg001_im001", text: "Mago" }],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      storage.putNodeData("web-rendering", "pg001", {
        sections: [{
          sectionIndex: 0,
          sectionId: "pg001_sec001",
          sectionType: "content",
          reasoning: "",
          html: '<p data-id="pg001_t001">Hello world</p><p data-id="pg001_im001_audio">Mago</p><p data-id="pg003_im007_audio">Legacy caption</p>',
        }],
      })
      storage.putNodeData("text-catalog", "book", {
        entries: [
          { id: "pg001_t001", text: "Hello world" },
          { id: "pg001_im001_audio", text: "Mago" },
          { id: "pg003_im007_audio", text: "Legacy caption" },
        ],
        generatedAt: "2026-01-01T00:00:00.000Z",
      })
      storage.putNodeData("core-tts-catalog", "en", {
        language: "en",
        generatedAt: "2026-01-01T00:00:00.000Z",
        entries: [
          readyCoreTtsEntry("pg001_t001", "Hello world"),
          readyCoreTtsEntry("pg001_im001_audio", "Mago"),
          readyCoreTtsEntry("pg003_im007_audio", "Legacy caption"),
        ],
      })
    } finally {
      storage.close()
    }

    generateSpeechFileMock.mockReset()
    generateSpeechFileMock.mockResolvedValue(undefined)
    const runner = createStageRunner()
    await runner.run(
      "element-audio-tts",
      {
        booksDir,
        credentials: { gemini: { apiKey: "gm-test" }, openai: { apiKey: "sk-test" } },
        promptsDir,
        configPath,
        fromStage: "speech",
        toStage: "speech",
      },
      { emit: () => undefined },
    )

    const ids = generateSpeechFileMock.mock.calls.map(
      ([input]) => (input as { textId: string }).textId,
    )
    expect(ids).toContain("pg001_im001_audio")
    expect(ids).not.toContain("pg003_im007_audio")
  })
})
