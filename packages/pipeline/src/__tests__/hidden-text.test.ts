import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { createPromptEngine } from "@adt/llm"
import type { GenerateObjectOptions, GenerateObjectResult, LLMModel, Message } from "@adt/llm"
import type { ContentNodeData, PageSectioningSection } from "@adt/types"
import { collectHiddenTexts, comparableText, hiddenTextLeakErrors } from "../hidden-text.js"
import { buildLlmRenderPromptContext } from "../llm-render-context.js"
import { renderSectionLlm } from "../render-llm.js"
import { buildRenderContext, type RenderConfig, type RenderSectionInput } from "../web-rendering.js"

/**
 * #1080: on `cuaderno4` page 9 the user hid a speech-bubble group, and a
 * re-render brought its text back as an `aria-hidden` decoration with no
 * `data-id`, copied from the page image.
 */
const leaf = (nodeId: string, text: string, isPruned = false, role = "paragraph"): ContentNodeData =>
  ({ nodeId, role, text, isPruned })
const group = (nodeId: string, children: ContentNodeData[], isPruned = false): ContentNodeData =>
  ({ nodeId, structure: "group", children, isPruned })

function makeSection(nodes: ContentNodeData[]): PageSectioningSection {
  return {
    sectionId: "pg009_sec001",
    sectionType: "text_only",
    backgroundColor: "#fff",
    textColor: "#000",
    pageNumber: 9,
    isPruned: false,
    nodes,
  }
}

/** The page from the report: a visible paragraph and a hidden speech-bubble group. */
const SPEECH_BUBBLE = "¡Hola! ¿Cómo estás?"
const section = makeSection([
  leaf("pg009_gp001_tx001", "Lee el texto."),
  group("pg009_gp002", [leaf("pg009_gp002_tx001", SPEECH_BUBBLE)], true),
])

const html = (inner: string) =>
  `<section role="region" data-section-type="text_only" data-section-id="pg009_sec001">${inner}</section>`
const VISIBLE = '<p data-id="pg009_gp001_tx001">Lee el texto.</p>'
const CLEAN_HTML = html(VISIBLE)
/** What the model produced: the hidden text, decorative, with no data-id. */
const LEAKING_HTML = html(
  `${VISIBLE}<div aria-hidden="true" class="rounded-full border p-4"><span>¡Hola!</span> <span>¿Cómo estás?</span></div>`,
)

describe("collectHiddenTexts", () => {
  it("lists a hidden leaf and every leaf under a hidden container", () => {
    expect(collectHiddenTexts(makeSection([
      leaf("t1", "Visible text"),
      leaf("t2", "Hidden on its own", true),
      group("g1", [leaf("t3", "First hidden line"), group("g2", [leaf("t4", "Nested hidden line")])], true),
    ]))).toEqual(["Hidden on its own", "First hidden line", "Nested hidden line"])
  })

  it("lists nothing for a section with nothing hidden", () => {
    expect(collectHiddenTexts(makeSection([leaf("t1", "Visible text"), group("g1", [leaf("t2", "More")])]))).toEqual([])
  })

  it("skips hidden images, which have no text", () => {
    expect(collectHiddenTexts(makeSection([{ nodeId: "pg009_im001", role: "image", isPruned: true }]))).toEqual([])
  })

  it("skips text too short to tell from a decorative glyph or a list marker", () => {
    expect(collectHiddenTexts(makeSection([
      leaf("t1", "1.", true),
      leaf("t2", "(a)", true),
      leaf("t3", "→", true),
      leaf("t4", "12", true),
      leaf("t5", "Sol", true),
    ]))).toEqual(["Sol"])
  })

  it("skips hidden text that is also visible, so an echo of visible text is not a leak", () => {
    expect(collectHiddenTexts(makeSection([
      leaf("t1", "Los animales del bosque"),
      leaf("t2", "LOS ANIMALES", true),
      leaf("t3", "Los animales del mar", true),
    ]))).toEqual(["Los animales del mar"])
  })

  // Sectioning sets isPruned itself for the roles in `pruned_role_types`
  // (header, footer, page_number and watermark by default). On a real book
  // that is where most hidden text comes from, and it is checked like text a
  // person hid: a model copies a running header from the page image the same way.
  it("lists page furniture that sectioning hid: running headers, footers and page numbers", () => {
    expect(collectHiddenTexts(makeSection([
      leaf("t1", "Unit 1 | Basketball", true, "header"),
      leaf("t2", "The rules of the game"),
      leaf("t3", "Ministry of Education", true, "footer"),
      leaf("t4", "171", true, "page_number"),
      leaf("t5", "42", true, "page_number"),
    ]))).toEqual(["Unit 1 | Basketball", "Ministry of Education", "171"])
  })

  it("lists text hidden twice once", () => {
    expect(collectHiddenTexts(makeSection([
      leaf("t1", "Página de práctica", true),
      leaf("t2", "PAGINA DE PRACTICA", true),
    ]))).toEqual(["Página de práctica"])
  })
})

describe("comparableText", () => {
  it("ignores case, accents, punctuation and spacing", () => {
    expect(comparableText("  ¡Hola!\n¿CÓMO   estás? ")).toBe("hola como estas")
  })
})

describe("hiddenTextLeakErrors", () => {
  const hidden = [SPEECH_BUBBLE]

  it("reports hidden text reproduced as an aria-hidden decoration with no data-id", () => {
    const errors = hiddenTextLeakErrors(LEAKING_HTML, hidden)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("Hidden content must not be rendered")
    expect(errors[0]).toContain(SPEECH_BUBBLE)
  })

  it("reports a running header reproduced outside every data-id element", () => {
    const errors = hiddenTextLeakErrors(
      html(`<div aria-hidden="true" class="text-xs uppercase">THEORY |</div>${VISIBLE}`),
      ["THEORY |"],
    )
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain("THEORY |")
  })

  // Most hidden text was hidden by sectioning, not by a person.
  it("does not say that a person hid the text", () => {
    const [error] = hiddenTextLeakErrors(LEAKING_HTML, hidden)
    expect(error).toContain("is hidden in this section")
    expect(error).not.toMatch(/user/i)
  })

  it("reports it whatever the case, accents or line breaks the model read from the image", () => {
    expect(hiddenTextLeakErrors(
      html(`${VISIBLE}<div aria-hidden="true">HOLA<br>como estas</div>`),
      hidden,
    )).toHaveLength(1)
  })

  it("reports it as screen-reader-only text too", () => {
    expect(hiddenTextLeakErrors(
      html(`${VISIBLE}<span class="sr-only">¡Hola! ¿Cómo estás?</span>`),
      hidden,
    )).toHaveLength(1)
  })

  it("reports decoration placed inside a group wrapper, which owns no text", () => {
    const inGroup = html(`<div data-id="pg009_gp001">${VISIBLE}<div aria-hidden="true">¡Hola! ¿Cómo estás?</div></div>`)
    expect(hiddenTextLeakErrors(inGroup, hidden, ["pg009_gp001"])).toHaveLength(1)
  })

  it("accepts a rendering without the hidden text", () => {
    expect(hiddenTextLeakErrors(CLEAN_HTML, hidden)).toEqual([])
  })

  it("accepts ordinary decoration", () => {
    expect(hiddenTextLeakErrors(
      html(`${VISIBLE}<span aria-hidden="true">→</span><span aria-hidden="true">★ Hola ★</span>`),
      hidden,
    )).toEqual([])
  })

  it("leaves text inside a content element to the text-match check", () => {
    // A visible leaf that happens to quote the hidden words is its own text.
    expect(hiddenTextLeakErrors(
      html('<p data-id="pg009_gp001_tx001">Ella dijo: ¡Hola! ¿Cómo estás?</p>'),
      hidden,
    )).toEqual([])
  })

  it("ignores script and style content", () => {
    expect(hiddenTextLeakErrors(
      html(`${VISIBLE}<style>/* hola como estas */</style>`),
      hidden,
    )).toEqual([])
  })

  it("has nothing to report when nothing is hidden", () => {
    expect(hiddenTextLeakErrors(LEAKING_HTML, [])).toEqual([])
    expect(hiddenTextLeakErrors(LEAKING_HTML, undefined)).toEqual([])
  })
})

describe("buildRenderContext hidden text", () => {
  it("carries the hidden text, and still leaves the hidden nodes out of the tree", () => {
    const context = buildRenderContext(section, new Map(), "book")
    expect(context.hidden_texts).toEqual([SPEECH_BUBBLE])
    expect(context.leaf_texts.map((text) => text.text_id)).toEqual(["pg009_gp001_tx001"])
    expect(JSON.stringify(context.nodes)).not.toContain("Hola")
  })

  it("adds nothing to the context of a section with nothing hidden", () => {
    const context = buildRenderContext(makeSection([leaf("pg009_gp001_tx001", "Lee el texto.")]), new Map(), "book")
    expect(Object.keys(context).sort()).toEqual(["group_ids", "image_refs", "leaf_texts", "nodes"])
  })
})

describe("renderSectionLlm rejects a rendering that brings hidden text back (#1080)", () => {
  const config: RenderConfig = {
    renderType: "llm",
    promptName: "web_generation_html",
    modelId: "openai:gpt-5.4",
    maxRetries: 2,
    timeoutMs: 1000,
    temperature: 0.2,
    answerPromptName: "",
    templateName: "",
  }

  function makeInput(): RenderSectionInput {
    return {
      label: "book",
      pageId: "pg009",
      pageImageBase64: "cGFnZQ==",
      sectionIndex: 0,
      section,
      context: buildRenderContext(section, new Map(), "book"),
    }
  }

  /**
   * Applies the caller's validator the way the real client does: an invalid
   * response is dropped and the next one is tried, up to `maxRetries` more.
   */
  function makeModel(responses: string[]) {
    const rejected: string[][] = []
    const contexts: Array<Record<string, unknown>> = []
    const model: LLMModel = {
      renderPrompt: async () => [{ role: "system", content: "You are a renderer." }],
      generateObject: async <T>(options: GenerateObjectOptions) => {
        contexts.push(options.context ?? {})
        for (let attempt = 0; attempt <= (options.maxRetries ?? 0); attempt++) {
          const object = { reasoning: "rendered", content: responses[attempt] }
          const check = options.validate?.(object, options.context ?? {}) ?? { valid: true, errors: [] }
          if (check.valid) return { object: (check.cleaned ?? object) as T } as GenerateObjectResult<T>
          rejected.push(check.errors)
        }
        throw new Error(`Validation failed: ${rejected.flat().join("; ")}`)
      },
    }
    return { model, rejected, contexts }
  }

  it("retries, and stores the rendering without the hidden text", async () => {
    const { model, rejected, contexts } = makeModel([LEAKING_HTML, CLEAN_HTML])
    const rendering = await renderSectionLlm(makeInput(), config, model)

    expect(rejected).toHaveLength(1)
    expect(rejected[0].join("\n")).toContain("Hidden content must not be rendered")
    expect(rendering.html).not.toContain("Hola")
    expect(rendering.html).toContain('data-id="pg009_gp001_tx001"')
    // The prompt is told what was hidden.
    expect(contexts[0].hidden_texts).toEqual([SPEECH_BUBBLE])
  })

  it("never stores a rendering that keeps the hidden text", async () => {
    const { model } = makeModel([LEAKING_HTML, LEAKING_HTML, LEAKING_HTML])
    await expect(renderSectionLlm(makeInput(), config, model)).rejects.toThrow("Hidden content must not be rendered")
  })

  // Storyboard dependency preparation evaluates a dynamic prompt with the
  // context from `buildLlmRenderPromptContext`, and a context-bound engine only
  // renders that exact context, so the renderer must send the same one.
  it("sends the context dependency preparation evaluates, with or without hidden text", async () => {
    const plain = makeSection([leaf("pg009_gp001_tx001", "Lee el texto.")])
    for (const target of [section, plain]) {
      const input = { ...makeInput(), section: target, context: buildRenderContext(target, new Map(), "book") }
      const { model, contexts } = makeModel([CLEAN_HTML])
      await renderSectionLlm(input, config, model)
      const prepared = buildLlmRenderPromptContext(input, config).promptContext
      expect(JSON.stringify(contexts[0])).toBe(JSON.stringify(prepared))
      expect("hidden_texts" in prepared).toBe(target === section)
    }
  })

  it("accepts the same decoration when the text is not hidden", async () => {
    // Unhide the group: the words are now content, and the model is free to
    // echo them. Only the ordinary checks apply.
    const visibleSection = makeSection([
      leaf("pg009_gp001_tx001", "Lee el texto."),
      group("pg009_gp002", [leaf("pg009_gp002_tx001", SPEECH_BUBBLE)]),
    ])
    const echoing = html(
      `${VISIBLE}<div data-id="pg009_gp002"><p data-id="pg009_gp002_tx001">${SPEECH_BUBBLE}</p></div>` +
      '<div aria-hidden="true">¡Hola! ¿Cómo estás?</div>',
    )
    const { model, rejected } = makeModel([echoing])
    const rendering = await renderSectionLlm(
      { ...makeInput(), section: visibleSection, context: buildRenderContext(visibleSection, new Map(), "book") },
      config,
      model,
    )
    expect(rejected).toEqual([])
    expect(rendering.html).toContain("pg009_gp002_tx001")
  })
})

describe("hidden-content prompt block (#1080)", () => {
  const promptsDir = path.join(process.cwd(), "prompts")
  const INCLUDE = '{% include "_hidden_content" -%}'
  const INCLUDE_LINE = /\{% include "_hidden_content" -%\}\r?\n/g
  const HEADING = "## HIDDEN CONTENT (do not reproduce)"
  const RENDER_PROMPTS = [
    "web_generation_html",
    "web_generation_html_overlay",
    "activity_multiple_choice",
    "activity_multi_select",
    "activity_underline_text",
    "activity_true_false",
    "activity_fill_in_the_blank",
    "activity_fill_in_a_table",
    "activity_matching",
    "activity_sorting",
    "activity_ordering",
    "activity_open_ended_answer",
  ]
  const REVIEW_PROMPTS = ["visual_review", "visual_review_flexible"]
  const ALL_PROMPTS = [...RENDER_PROMPTS, ...REVIEW_PROMPTS]

  const context: Record<string, unknown> = {
    page_image_base64: "page-image",
    source_pages: [],
    section_id: "pg009_sec001",
    section_type: "text_only",
    images: [],
    nodes: [{ node_id: "pg009_gp001_tx001", role: "paragraph", text: "Lee el texto." }],
    leaf_texts: [],
    group_ids: [],
    styleguide: "",
    book_fonts: [],
    typography: [],
    viewports: [{ label: "Desktop", width: 1280, tailwind_prefix: "" }],
    user_instructions: "",
    has_merged_content: false,
    current_html: "<section></section>",
    screenshots: [],
  }

  /** The prompts as they were before the block existed: same files, include lines removed. */
  const withoutBlockDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-prompts-no-hidden-content-"))
  for (const file of fs.readdirSync(promptsDir)) {
    if (file === "_hidden_content.liquid") continue
    const source = path.join(promptsDir, file)
    if (!fs.statSync(source).isFile()) continue
    fs.writeFileSync(path.join(withoutBlockDir, file), fs.readFileSync(source, "utf8").replace(INCLUDE_LINE, ""))
  }
  afterAll(() => fs.rmSync(withoutBlockDir, { recursive: true, force: true }))

  const current = createPromptEngine(promptsDir)
  const before = createPromptEngine(withoutBlockDir)

  function systemText(messages: Message[]): string {
    return messages
      .filter((message) => message.role === "system")
      .map((message) =>
        typeof message.content === "string"
          ? message.content
          : message.content.filter((part) => part.type === "text").map((part) => part.text).join("\n"),
      )
      .join("\n")
  }

  it("is wired into the twelve render prompts and the two visual-review prompts", () => {
    expect(fs.readFileSync(path.join(promptsDir, "_render_fidelity.liquid"), "utf8")).toContain(INCLUDE)
    for (const name of RENDER_PROMPTS) {
      expect(fs.readFileSync(path.join(promptsDir, `${name}.liquid`), "utf8"), name).toContain('{% include "_render_fidelity" %}')
    }
    for (const name of REVIEW_PROMPTS) {
      expect(fs.readFileSync(path.join(promptsDir, `${name}.liquid`), "utf8"), name).toContain(INCLUDE)
    }
  })

  // A model-specific variant replaces the base prompt for that model, so it
  // has to carry the block too: through `_render_fidelity`, or by its own
  // include for the review prompts.
  const VARIANTS: Array<[modelId: string, name: string]> = [
    ["openai:gpt-6.1-sol", "web_generation_html"],
    ["openai:gpt-6.1-sol", "visual_review"],
    ["openai:gpt-6.1-sol", "visual_review_flexible"],
    ["openai:gpt-6-luna", "web_generation_html"],
  ]
  for (const [modelId, name] of VARIANTS) {
    it(`${name} for ${modelId} names the hidden text, and only when there is some`, async () => {
      expect(current.resolvePrompt(name, { modelId }).filePath).not.toBe(path.join(promptsDir, `${name}.liquid`))
      const withHidden = systemText(await current.renderPrompt(name, { ...context, hidden_texts: [SPEECH_BUBBLE] }, { modelId }))
      expect(withHidden).toContain(HEADING)
      expect(withHidden).toContain(`- "${SPEECH_BUBBLE}"`)
      expect(systemText(await current.renderPrompt(name, context, { modelId }))).not.toContain(HEADING)
    })
  }

  for (const name of ALL_PROMPTS) {
    it(`${name} names the hidden text and forbids reproducing it`, async () => {
      const rendered = await current.renderPrompt(name, { ...context, hidden_texts: [SPEECH_BUBBLE, "Segunda burbuja"] })
      const system = systemText(rendered)
      expect(system).toContain(HEADING)
      expect(system).toContain(`- "${SPEECH_BUBBLE}"`)
      expect(system).toContain('- "Segunda burbuja"')
    })

    // Most hidden text is page furniture that sectioning hid, so the block
    // must not tell the model that a person removed it.
    it(`${name} does not say that a person removed the hidden text`, async () => {
      const rendered = await current.renderPrompt(name, { ...context, hidden_texts: ["Unit 1 | Basketball"] })
      const system = systemText(rendered)
      const block = system.slice(system.indexOf(HEADING), system.indexOf("had never been on the page."))
      expect(block).toContain("The text below is hidden in this section.")
      expect(block).not.toMatch(/user/i)
    })

    // The prompt text is the LLM cache key. A section with nothing hidden must
    // not lose its cached rendering because this block exists.
    it(`${name} renders unchanged for a section with nothing hidden`, async () => {
      const original = await before.renderPrompt(name, context)
      for (const hiddenTexts of [undefined, []]) {
        const rendered = await current.renderPrompt(name, { ...context, hidden_texts: hiddenTexts })
        expect(rendered, `hidden_texts=${JSON.stringify(hiddenTexts)}`).toEqual(original)
        expect(systemText(rendered)).not.toContain(HEADING)
      }
    })
  }
})
