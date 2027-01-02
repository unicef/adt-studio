import fs from "node:fs"
import path from "node:path"
import os from "node:os"
import { JSDOM } from "jsdom"
import { describe, expect, it, beforeEach, afterEach } from "vitest"
import { captureLiquidSources } from "@adt/llm"
import { setLeafRole, type ContentNodeData, type PageSectioningSection } from "@adt/types"
import { loadBookConfig } from "../config.js"
import { createTemplateEngine, renderSectionTemplate } from "../render-template.js"
import { captureStoryboardInputs } from "../storyboard-captured-inputs.js"
import { createStoryboardRenderDependencies } from "../storyboard-render-dependencies.js"
import {
  buildRenderContext,
  type RenderConfig,
  type RenderSectionInput,
} from "../web-rendering.js"

const templateConfig: RenderConfig = {
  renderType: "template",
  promptName: "",
  modelId: "",
  maxRetries: 0,
  timeoutMs: 0,
  temperature: 0,
  answerPromptName: "",
  templateName: "test_render",
}

// ── Tree-node helpers ────────────────────────────────────────────

function leafNode(nodeId: string, role: string, text: string, isPruned = false): ContentNodeData {
  return { nodeId, isPruned, role, text }
}

function groupNode(
  nodeId: string,
  structure: string,
  children: ContentNodeData[],
  isPruned = false,
): ContentNodeData {
  return { nodeId, isPruned, structure, children }
}

function imageNode(nodeId: string, imageId: string, isPruned = false): ContentNodeData {
  return {
    nodeId,
    isPruned,
    structure: "image_group",
    children: [{ nodeId: imageId, isPruned: false, role: "image" }],
  }
}

interface InputOverrides {
  sectionId?: string
  sectionType?: string
  nodes?: ContentNodeData[]
  backgroundColor?: string
  textColor?: string
  images?: Map<string, { base64: string; width?: number; height?: number }>
  label?: string
}

function makeInput(overrides: InputOverrides = {}): RenderSectionInput {
  const label = overrides.label ?? "test-book"
  const nodes = overrides.nodes ?? [
    groupNode("pg001_gp001", "paragraph", [
      leafNode("pg001_gp001_tx001", "text", "Hello world"),
    ]),
  ]
  const section: PageSectioningSection = {
    sectionId: overrides.sectionId ?? "pg001_sec001",
    sectionType: overrides.sectionType ?? "text_only",
    nodes,
    backgroundColor: overrides.backgroundColor ?? "#ffffff",
    textColor: overrides.textColor ?? "#000000",
    pageNumber: 1,
    isPruned: false,
  }
  const images = overrides.images ?? new Map()
  const context = buildRenderContext(section, images, label)
  return {
    label,
    pageId: "pg001",
    pageImageBase64: "base64img",
    sectionIndex: 0,
    section,
    context,
  }
}

describe("createTemplateEngine", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "template-test-"))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true })
  })

  it("renders a Liquid template with context", async () => {
    fs.writeFileSync(
      path.join(tmpDir, "simple.liquid"),
      '<section><p data-id="{{ nodes[0].node_id }}">{{ nodes[0].text }}</p></section>',
    )

    const engine = createTemplateEngine(tmpDir)
    const html = await engine.render("simple", {
      nodes: [{ node_id: "tx001", role: "text", text: "Hello" }],
    })

    expect(html).toContain('data-id="tx001"')
    expect(html).toContain("Hello")
  })

  it("supports recursive iteration over a tree", async () => {
    fs.writeFileSync(
      path.join(tmpDir, "loop.liquid"),
      `<section>{% for node in nodes %}{% if node.role %}<p data-id="{{ node.node_id }}">{{ node.text }}</p>{% elsif node.structure == "image_group" %}<img data-id="{{ node.image_id }}" src="{{ node.image_url }}">{% endif %}{% endfor %}</section>`,
    )

    const engine = createTemplateEngine(tmpDir)
    const html = await engine.render("loop", {
      nodes: [
        { node_id: "tx001", role: "text", text: "First" },
        { node_id: "tx002", role: "text", text: "Second" },
        { node_id: "ig001", structure: "image_group", image_id: "im001", image_url: "/api/books/test/images/im001" },
      ],
    })

    expect(html).toContain('data-id="tx001"')
    expect(html).toContain('data-id="tx002"')
    expect(html).toContain('data-id="im001"')
  })
})

describe("renderSectionTemplate", () => {
  let tmpDir: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "template-test-"))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true })
  })

  it("renders a section and validates the output", async () => {
    fs.writeFileSync(
      path.join(tmpDir, "test_render.liquid"),
      `<div id="content" class="container"><section data-section-type="{{ section_type }}" data-section-id="{{ section_id }}">{% for leaf in leaf_texts %}<p data-id="{{ leaf.text_id }}">{{ leaf.text }}</p>{% endfor %}</section></div>`,
    )

    const engine = createTemplateEngine(tmpDir)
    const result = await renderSectionTemplate(makeInput(), templateConfig, engine)

    expect(result.sectionIndex).toBe(0)
    expect(result.sectionType).toBe("text_only")
    expect(result.reasoning).toBe("template-based rendering")
    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
    expect(result.html).toContain("Hello world")
    expect(result.html).toContain("<section")
  })

  it("renders images with rewritten src URLs", async () => {
    fs.writeFileSync(
      path.join(tmpDir, "test_render.liquid"),
      `<div id="content" class="container"><section data-section-type="{{ section_type }}" data-section-id="{{ section_id }}">{% for img in image_refs %}<img data-id="{{ img.image_id }}" src="{{ img.image_url }}">{% endfor %}</section></div>`,
    )

    const input = makeInput({
      nodes: [imageNode("pg001_ig001", "pg001_im001")],
      images: new Map([["pg001_im001", { base64: "base64data" }]]),
    })

    const engine = createTemplateEngine(tmpDir)
    const result = await renderSectionTemplate(input, templateConfig, engine)

    expect(result.html).toContain('data-id="pg001_im001"')
    expect(result.html).toContain('src="/api/books/test-book/images/pg001_im001"')
  })

  it("passes section metadata to the template context", async () => {
    fs.writeFileSync(
      path.join(tmpDir, "test_render.liquid"),
      `<div id="content" class="container"><section data-section-type="{{ section_type }}" data-section-id="{{ section_id }}" style="background: {{ background_color }}; color: {{ text_color }};">{% for leaf in leaf_texts %}<p data-id="{{ leaf.text_id }}">{{ leaf.text }}</p>{% endfor %}</section></div>`,
    )

    const engine = createTemplateEngine(tmpDir)
    const result = await renderSectionTemplate(makeInput(), templateConfig, engine)

    expect(result.html).toContain('data-section-type="text_only"')
    expect(result.html).toContain('data-section-id="pg001_sec001"')
    expect(result.html).toContain("background: #ffffff")
    expect(result.html).toContain("color: #000000")
  })

  it("throws when template produces HTML without a section tag", async () => {
    fs.writeFileSync(
      path.join(tmpDir, "test_render.liquid"),
      `<div>{% for leaf in leaf_texts %}<p data-id="{{ leaf.text_id }}">{{ leaf.text }}</p>{% endfor %}</div>`,
    )

    const engine = createTemplateEngine(tmpDir)
    await expect(
      renderSectionTemplate(makeInput(), templateConfig, engine),
    ).rejects.toThrow('Template "test_render" produced invalid HTML')
  })

  it("throws when template produces text outside data-id elements", async () => {
    fs.writeFileSync(
      path.join(tmpDir, "test_render.liquid"),
      `<div id="content" class="container"><section data-section-type="{{ section_type }}" data-section-id="{{ section_id }}">Loose text here{% for leaf in leaf_texts %}<p data-id="{{ leaf.text_id }}">{{ leaf.text }}</p>{% endfor %}</section></div>`,
    )

    const engine = createTemplateEngine(tmpDir)
    await expect(
      renderSectionTemplate(makeInput(), templateConfig, engine),
    ).rejects.toThrow('Template "test_render" produced invalid HTML')
  })

  it("handles mixed text leaves and images", async () => {
    fs.writeFileSync(
      path.join(tmpDir, "test_render.liquid"),
      `<div id="content" class="container"><section data-section-type="{{ section_type }}" data-section-id="{{ section_id }}">{% for leaf in leaf_texts %}<p data-id="{{ leaf.text_id }}">{{ leaf.text }}</p>{% endfor %}{% for img in image_refs %}<img data-id="{{ img.image_id }}" src="{{ img.image_url }}">{% endfor %}</section></div>`,
    )

    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "paragraph", [
          leafNode("pg001_gp001_tx001", "text", "Hello"),
        ]),
        imageNode("pg001_ig001", "pg001_im001"),
      ],
      images: new Map([["pg001_im001", { base64: "base64data" }]]),
    })

    const engine = createTemplateEngine(tmpDir)
    const result = await renderSectionTemplate(input, templateConfig, engine)

    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
    expect(result.html).toContain('data-id="pg001_im001"')
  })
})

// #1230: a template saved for one book must be the one that book renders with.
describe("createTemplateEngine with a book root before the global root", () => {
  const globalTemplatesDir = path.resolve(__dirname, "../../../../templates")
  let bookTemplatesDir: string

  beforeEach(() => {
    bookTemplatesDir = fs.mkdtempSync(path.join(os.tmpdir(), "book-templates-"))
  })

  afterEach(() => {
    fs.rmSync(bookTemplatesDir, { recursive: true, force: true })
  })

  it("renders the book's template instead of the global one of the same name", async () => {
    const globalSource = fs.readFileSync(path.join(globalTemplatesDir, "two_column_story.liquid"), "utf-8")
    fs.writeFileSync(
      path.join(bookTemplatesDir, "two_column_story.liquid"),
      globalSource.replace('class="w-full"', 'class="w-full book-override-marker"'),
    )
    const config = { ...templateConfig, templateName: "two_column_story" }

    const overridden = await renderSectionTemplate(
      makeInput(),
      config,
      createTemplateEngine([bookTemplatesDir, globalTemplatesDir]),
    )
    const global = await renderSectionTemplate(makeInput(), config, createTemplateEngine(globalTemplatesDir))

    expect(overridden.html).toContain("book-override-marker")
    // The override includes `_render_node`, which only the global root holds.
    expect(overridden.html).toContain('data-id="pg001_gp001_tx001"')
    expect(global.html).not.toContain("book-override-marker")
  })

  it("uses the global template for a name the book does not override", async () => {
    fs.writeFileSync(path.join(bookTemplatesDir, "two_column_story.liquid"), "<section>book</section>")
    const config = { ...templateConfig, templateName: "one_column_render" }

    const result = await renderSectionTemplate(
      makeInput(),
      config,
      createTemplateEngine([bookTemplatesDir, globalTemplatesDir]),
    )

    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
  })

  it("uses the global template when the book has no templates folder", async () => {
    const missingDir = path.join(bookTemplatesDir, "does-not-exist")
    const config = { ...templateConfig, templateName: "one_column_render" }

    const result = await renderSectionTemplate(
      makeInput(),
      config,
      createTemplateEngine([missingDir, globalTemplatesDir]),
    )

    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
  })

  // Stage runs, targeted and page re-renders and the CLI all render with the
  // engine built from Storyboard's admitted capture, not from a live root.
  it("renders the book's template through the admitted Storyboard capture", async () => {
    const bookRoot = fs.mkdtempSync(path.join(os.tmpdir(), "book-"))
    try {
      fs.mkdirSync(path.join(bookRoot, "templates"))
      const globalSource = fs.readFileSync(path.join(globalTemplatesDir, "two_column_story.liquid"), "utf-8")
      fs.writeFileSync(
        path.join(bookRoot, "templates", "two_column_story.liquid"),
        globalSource.replace('class="w-full"', 'class="w-full book-override-marker"'),
      )
      fs.writeFileSync(path.join(bookRoot, "config.yaml"), "default_render_strategy: two_column_story\n")
      const appConfig = loadBookConfig(
        path.basename(bookRoot),
        path.dirname(bookRoot),
        path.resolve(__dirname, "../../../../config.yaml"),
      )
      const sources = { templatesDir: globalTemplatesDir, resolveStyleguide: () => undefined }
      const config = { ...templateConfig, templateName: "two_column_story" }

      const captured = captureStoryboardInputs(bookRoot, appConfig, sources)
      const { templateEngine } = createStoryboardRenderDependencies(captured)
      const result = await renderSectionTemplate(makeInput(), config, templateEngine)

      expect(captured.templates.complete).toBe(true)
      expect(result.html).toContain("book-override-marker")
      expect(result.html).toContain('data-id="pg001_gp001_tx001"')

      fs.rmSync(path.join(bookRoot, "templates"), { recursive: true, force: true })
      const shared = createStoryboardRenderDependencies(captureStoryboardInputs(bookRoot, appConfig, sources))
      expect((await renderSectionTemplate(makeInput(), config, shared.templateEngine)).html).not.toContain("book-override-marker")
    } finally {
      fs.rmSync(bookRoot, { recursive: true, force: true })
    }
  })
})

describe("one_column_render.liquid", () => {
  const templatesDir = path.resolve(__dirname, "../../../../templates")

  it("renders a single text group via the recursive partial", async () => {
    const engine = createTemplateEngine(templatesDir)
    const config = { ...templateConfig, templateName: "one_column_render" }
    const result = await renderSectionTemplate(makeInput(), config, engine)

    expect(result.html).toContain("<section")
    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
    expect(result.html).toContain("Hello world")
  })

  it("escapes text content to prevent HTML injection", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "paragraph", [
          leafNode("pg001_gp001_tx001", "text", '<img src=x onerror=alert("xss")>'),
        ]),
      ],
    })
    const config = { ...templateConfig, templateName: "one_column_render" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain("&lt;img src=x onerror=alert(&quot;xss&quot;)&gt;")
    expect(result.html).not.toContain('<img src=x onerror=alert("xss")>')
  })
})

describe("two_column_render.liquid", () => {
  const templatesDir = path.resolve(__dirname, "../../../../templates")

  it("renders a single text group", async () => {
    const engine = createTemplateEngine(templatesDir)
    const config = { ...templateConfig, templateName: "two_column_render" }
    const result = await renderSectionTemplate(makeInput(), config, engine)

    expect(result.html).toContain("<section")
    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
    expect(result.html).toContain("Hello world")
  })

  it("renders text and image in two columns", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "paragraph", [
          leafNode("pg001_gp001_tx001", "text", "Some text"),
        ]),
        imageNode("pg001_ig001", "pg001_im001"),
      ],
      images: new Map([["pg001_im001", { base64: "base64data" }]]),
    })
    const config = { ...templateConfig, templateName: "two_column_render" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
    expect(result.html).toContain('data-id="pg001_im001"')
    expect(result.html).toContain("lg:basis-1/2")
  })

  it("renders two images side by side", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        imageNode("pg001_ig001", "pg001_im001"),
        imageNode("pg001_ig002", "pg001_im002"),
      ],
      images: new Map([
        ["pg001_im001", { base64: "base64a" }],
        ["pg001_im002", { base64: "base64b" }],
      ]),
    })
    const config = { ...templateConfig, templateName: "two_column_render" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain('data-id="pg001_im001"')
    expect(result.html).toContain('data-id="pg001_im002"')
  })

  it("escapes text content to prevent HTML injection", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "paragraph", [
          leafNode("pg001_gp001_tx001", "text", '<img src=x onerror=alert("xss")>'),
        ]),
      ],
    })
    const config = { ...templateConfig, templateName: "two_column_render" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain("&lt;img src=x onerror=alert(&quot;xss&quot;)&gt;")
    expect(result.html).not.toContain('<img src=x onerror=alert("xss")>')
  })

  it("renders heading leaves as <h2> with data-id", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "group", [
          leafNode("pg001_gp001_tx001", "heading", "Lesson heading"),
        ]),
      ],
    })
    const config = { ...templateConfig, templateName: "two_column_render" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain("<section")
    expect(result.html).not.toContain('role="article"')
    expect(result.html).toContain('<h2 class="adt-h2" data-id="pg001_gp001_tx001">Lesson heading</h2>')
  })

  it("renders authoritative level-four headings semantically", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        {
          nodeId: "pg001_tx001",
          isPruned: false,
          role: "heading",
          text: "A deeper heading",
          headingLevel: 4,
        },
      ],
    })
    const config = { ...templateConfig, templateName: "two_column_render" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain(
      '<h4 class="adt-h4" data-id="pg001_tx001">A deeper heading</h4>',
    )
  })

  describe("heading containers", () => {
    const render = async (children: ContentNodeData[], templateName = "two_column_render") => {
      const engine = createTemplateEngine(templatesDir)
      const input = makeInput({ nodes: [groupNode("pg001_hd001", "heading", children)] })
      const result = await renderSectionTemplate(input, { ...templateConfig, templateName }, engine)
      return result.html
    }

    it("splits a title and subtitle into their own heading levels (#812)", async () => {
      for (const templateName of ["one_column_render", "two_column_render", "two_column_story"]) {
        const html = await render(
          [
            leafNode("pg001_tx001", "chapter_title", "Book title"),
            leafNode("pg001_tx002", "subheading", "Book subtitle"),
          ],
          templateName,
        )
        expect(html).toContain('<h1 class="adt-h1"><span data-id="pg001_tx001">Book title</span></h1>')
        expect(html).toContain('<h3 class="adt-h3"><span data-id="pg001_tx002">Book subtitle</span></h3>')
      }
    })

    it("keeps consecutive same-level lines in one heading and splits where the level changes", async () => {
      const html = await render([
        leafNode("pg001_tx001", "chapter_title", "Unit 3"),
        leafNode("pg001_tx002", "chapter_title", "Our planet"),
        leafNode("pg001_tx003", "section_heading", "Lesson 1"),
      ])
      expect(html).toContain(
        '<h1 class="adt-h1"><span data-id="pg001_tx001">Unit 3</span> <span data-id="pg001_tx002">Our planet</span></h1>',
      )
      expect(html).toContain('<h2 class="adt-h2"><span data-id="pg001_tx003">Lesson 1</span></h2>')
    })

    it("renders a plain leaf in a split container as a paragraph", async () => {
      const html = await render([
        leafNode("pg001_tx001", "text", "Grade 4"),
        leafNode("pg001_tx002", "chapter_title", "Society and Environment"),
      ])
      expect(html).toContain('<p data-id="pg001_tx001">Grade 4</p>')
      expect(html).toContain('<h1 class="adt-h1"><span data-id="pg001_tx002">Society and Environment</span></h1>')
    })

    it("leaves containers the template already renders correctly unchanged", async () => {
      // Same role on every line: one heading holding all lines.
      expect(
        await render([
          leafNode("pg001_tx001", "chapter_title", "Line one"),
          leafNode("pg001_tx002", "chapter_title", "Line two"),
        ]),
      ).toContain('<h1 class="adt-h1"><span data-id="pg001_tx001">Line one</span> <span data-id="pg001_tx002">Line two</span></h1>')
      // No heading child: the <h2> fallback.
      expect(
        await render([
          leafNode("pg001_tx001", "text", "First"),
          leafNode("pg001_tx002", "text", "Second"),
        ]),
      ).toContain('<h2 class="adt-h2"><span data-id="pg001_tx001">First</span> <span data-id="pg001_tx002">Second</span></h2>')
      // A plain leaf before an h2-level heading already validates inside the fallback <h2>.
      expect(
        await render([
          leafNode("pg001_tx001", "text", "Unit 1"),
          leafNode("pg001_tx002", "section_heading", "Lesson 1"),
        ]),
      ).toContain('<h2 class="adt-h2"><span data-id="pg001_tx001">Unit 1</span> <span data-id="pg001_tx002">Lesson 1</span></h2>')
    })

    it("routes an image child of a split container to the image column once (#812, pg054)", async () => {
      const engine = createTemplateEngine(templatesDir)
      const input = makeInput({
        nodes: [
          groupNode("pg001_hd001", "heading", [
            { nodeId: "pg001_im001", isPruned: false, role: "image" },
            leafNode("pg001_tx001", "subheading", "Unit 5"),
            leafNode("pg001_tx002", "section_heading", "Our community"),
          ]),
          groupNode("pg001_gp001", "paragraph", [leafNode("pg001_tx003", "text", "Body")]),
        ],
        images: new Map([["pg001_im001", { base64: "base64data" }]]),
      })
      const config = { ...templateConfig, templateName: "two_column_render" }
      const { html } = await renderSectionTemplate(input, config, engine)
      expect(html.match(/data-id="pg001_im001"/g)).toHaveLength(1)
      expect(html).toContain('<h3 class="adt-h3"><span data-id="pg001_tx001">Unit 5</span></h3>')
      expect(html).toContain('<h2 class="adt-h2"><span data-id="pg001_tx002">Our community</span></h2>')
      // The image column follows the text column, so the icon is not inside a heading.
      expect(html.indexOf('data-id="pg001_im001"')).toBeGreaterThan(html.indexOf('data-id="pg001_tx003"'))
    })

    it("keeps a heading leaf without heading_level inside a heading tag when a nested container is split", async () => {
      for (const templateName of ["one_column_render", "two_column_render", "two_column_story"]) {
        const engine = createTemplateEngine(templatesDir)
        const input = makeInput({
          nodes: [
            groupNode("pg001_tb001", "table", [
              groupNode("pg001_tr001", "table_row", [
                groupNode("pg001_td001", "table_cell", [
                  groupNode("pg001_hd001", "heading", [
                    leafNode("pg001_tx001", "heading", "Unit 2"),
                    leafNode("pg001_tx002", "subheading", "Lesson 1"),
                  ]),
                ]),
              ]),
            ]),
          ],
        })
        const { html } = await renderSectionTemplate(input, { ...templateConfig, templateName }, engine)
        // Lifted out of the container on its own, the leaf would render as a
        // <span> directly in the <td>, outside any heading, and fail validation.
        expect(html).toContain('<h2 class="adt-h2" data-id="pg001_tx001">Unit 2</h2>')
        expect(html).toContain('<h3 class="adt-h3" data-id="pg001_tx002">Lesson 1</h3>')
      }
    })
  })

  it("routes a non-image_group container holding an image leaf into the image column", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "paragraph", [
          leafNode("pg001_gp001_tx001", "text", "Some text"),
        ]),
        groupNode("pg001_panel001", "panel", [
          { nodeId: "pg001_im001", isPruned: false, role: "image" },
        ]),
      ],
      images: new Map([["pg001_im001", { base64: "base64data" }]]),
    })
    const config = { ...templateConfig, templateName: "two_column_render" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
    expect(result.html).toContain('data-id="pg001_im001"')
    expect(result.html).toContain("lg:basis-1/2")
  })

  it("routes a deeply nested image (3+ levels) into the image column", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "paragraph", [
          leafNode("pg001_gp001_tx001", "text", "Some text"),
        ]),
        groupNode("pg001_panel001", "panel", [
          groupNode("pg001_panel001_ig001", "image_group", [
            { nodeId: "pg001_im001", isPruned: false, role: "image" },
          ]),
        ]),
      ],
      images: new Map([["pg001_im001", { base64: "base64data" }]]),
    })
    const config = { ...templateConfig, templateName: "two_column_render" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
    expect(result.html).toContain('data-id="pg001_im001"')
    expect(result.html).toContain("lg:basis-1/2")
  })

  it("splits a mixed image_group (image + text leaves) into two columns", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "image_group", [
          { nodeId: "pg001_im001", isPruned: false, role: "image" },
          leafNode("pg001_gp001_tx001", "text", "Overlay line one"),
          leafNode("pg001_gp001_tx002", "text", "Overlay line two"),
        ]),
      ],
      images: new Map([["pg001_im001", { base64: "base64data" }]]),
    })
    const config = { ...templateConfig, templateName: "two_column_render" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain('data-id="pg001_im001"')
    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
    expect(result.html).toContain('data-id="pg001_gp001_tx002"')
    expect(result.html).toContain("lg:basis-1/2")
  })
})

describe("nested content in the built-in templates", () => {
  const templatesDir = path.resolve(__dirname, "../../../../templates")
  const templates = ["one_column_render", "two_column_render", "two_column_story"]

  async function render(templateName: string, nodes: ContentNodeData[]) {
    const engine = createTemplateEngine(templatesDir)
    return renderSectionTemplate(makeInput({ nodes }), { ...templateConfig, templateName }, engine)
  }

  it.each(templates)("%s hoists a heading out of a paragraph", async (templateName) => {
    const result = await render(templateName, [
      groupNode("pg017_gp001", "paragraph", [
        leafNode("pg017_n0058", "text", "Before"),
        leafNode("pg017_n0059", "section_heading", "Volcanoes"),
        leafNode("pg017_n0060", "text", "Lava is molten rock."),
      ]),
    ])

    expect(result.html).toContain(
      '<p><span data-id="pg017_n0058">Before</span></p>' +
        '<h2 class="adt-h2" data-id="pg017_n0059">Volcanoes</h2>' +
        '<p><span data-id="pg017_n0060">Lava is molten rock.</span></p>',
    )
  })

  it.each(templates)("%s hoists a heading out of preformatted text", async (templateName) => {
    const result = await render(templateName, [
      groupNode("pg001_gp001", "preformatted", [
        { nodeId: "pg001_tx001", isPruned: false, role: "heading", text: "Deep", headingLevel: 4 },
        leafNode("pg001_tx002", "text", "code"),
      ]),
    ])

    expect(result.html).toContain(
      '<h4 class="adt-h4" data-id="pg001_tx001">Deep</h4>' +
        '<pre class="whitespace-pre-wrap"><span data-id="pg001_tx002">code</span></pre>',
    )
  })

  it.each(templates)("%s renders a heading inside a list item semantically", async (templateName) => {
    const result = await render(templateName, [
      groupNode("pg001_ls001", "list", [
        groupNode("pg001_li001", "list_item", [
          leafNode("pg001_tx001", "subheading", "Step one"),
          leafNode("pg001_tx002", "text", "Mix the paint."),
        ]),
      ]),
    ])

    expect(result.html).toContain(
      '<li><h3 class="adt-h3" data-id="pg001_tx001">Step one</h3> <span data-id="pg001_tx002">Mix the paint.</span></li>',
    )
  })

  it.each(templates)("%s keeps a nested list inside its parent list item", async (templateName) => {
    const { html } = await render(templateName, [
      groupNode("pg001_ls001", "list", [
        groupNode("pg001_li001", "list_item", [
          leafNode("pg001_tx001", "section_heading", "Unit 1"),
          groupNode("pg001_ls002", "list", [
            groupNode("pg001_li002", "list_item", [
              leafNode("pg001_tx002", "text", "Lesson 1"),
            ]),
          ]),
        ]),
        groupNode("pg001_li003", "list_item", [leafNode("pg001_tx003", "text", "Unit 2")]),
      ]),
    ])

    const list = JSDOM.fragment(html).querySelector("ul")!
    const units = list.querySelectorAll(":scope > li")
    expect(units).toHaveLength(2)
    expect(units[0].querySelector(":scope > h2")?.textContent).toBe("Unit 1")
    expect(units[0].querySelector(":scope > ul > li")?.textContent).toBe("Lesson 1")
    expect(units[1].textContent).toBe("Unit 2")
    expect(Array.from(list.querySelectorAll("[data-id]"), (el) => el.getAttribute("data-id")))
      .toEqual(["pg001_tx001", "pg001_tx002", "pg001_tx003"])
  })

  it.each(templates)("%s keeps a list inside its table cell", async (templateName) => {
    const { html } = await render(templateName, [
      groupNode("pg001_tb001", "table", [
        groupNode("pg001_tr001", "table_row", [
          groupNode("pg001_td001", "table_cell", [
            leafNode("pg001_tx001", "text", "Steps"),
            groupNode("pg001_ls001", "list", [
              groupNode("pg001_li001", "list_item", [leafNode("pg001_tx002", "text", "First")]),
              groupNode("pg001_li002", "list_item", [leafNode("pg001_tx003", "text", "Second")]),
            ]),
            leafNode("pg001_tx004", "text", "After"),
          ]),
          groupNode("pg001_td002", "table_cell", [leafNode("pg001_tx005", "text", "Other cell")]),
        ]),
      ]),
    ])

    const table = JSDOM.fragment(html).querySelector("table")!
    const cells = table.querySelectorAll("td")
    expect(cells).toHaveLength(2)
    expect(Array.from(cells[0].querySelectorAll(":scope > ul > li"), (item) => item.textContent))
      .toEqual(["First", "Second"])
    expect(cells[0].querySelector(":scope > li")).toBeNull()
    expect(cells[1].textContent).toBe("Other cell")
    expect(Array.from(table.querySelectorAll("[data-id]"), (el) => el.getAttribute("data-id")))
      .toEqual(["pg001_tx001", "pg001_tx002", "pg001_tx003", "pg001_tx004", "pg001_tx005"])
  })

  it.each(templates)("%s keeps a nested list inside its activity option", async (templateName) => {
    const { html } = await render(templateName, [
      groupNode("pg001_ac001", "activity", [
        groupNode("pg001_op001", "activity_option", [
          leafNode("pg001_tx001", "text", "Option A"),
          groupNode("pg001_ls001", "list", [
            groupNode("pg001_li001", "list_item", [leafNode("pg001_tx002", "text", "Detail")]),
          ]),
        ]),
        groupNode("pg001_op002", "activity_option", [leafNode("pg001_tx003", "text", "Option B")]),
      ]),
    ])

    const activity = JSDOM.fragment(html).querySelector('[data-id="pg001_ac001"]')!
    const options = activity.querySelectorAll(":scope > li")
    expect(options).toHaveLength(2)
    expect(options[0].querySelector(":scope > ul > li")?.textContent).toBe("Detail")
    expect(options[1].textContent).toBe("Option B")
    expect(Array.from(activity.querySelectorAll("[data-id]"), (el) => el.getAttribute("data-id")))
      .toEqual(["pg001_tx001", "pg001_tx002", "pg001_tx003"])
  })

  it.each(templates)("%s renders a heading inside a table cell semantically", async (templateName) => {
    const result = await render(templateName, [
      groupNode("pg001_tb001", "table", [
        groupNode("pg001_tr001", "table_row", [
          groupNode("pg001_td001", "table_cell", [
            leafNode("pg001_tx001", "section_heading", "Column"),
          ]),
        ]),
      ]),
    ])

    expect(result.html).toContain('<h2 class="adt-h2" data-id="pg001_tx001">Column</h2></td>')
  })

  it.each(templates)("%s renders a heading inside an activity option semantically", async (templateName) => {
    const result = await render(templateName, [
      groupNode("pg001_ac001", "activity", [
        groupNode("pg001_op001", "activity_option", [
          leafNode("pg001_tx001", "subheading", "Option A"),
          leafNode("pg001_tx002", "text", "Lava"),
        ]),
      ]),
    ])

    expect(result.html).toContain(
      '<li><h3 class="adt-h3" data-id="pg001_tx001">Option A</h3> <span data-id="pg001_tx002">Lava</span></li>',
    )
  })

  it.each(templates)("%s hoists a heading without heading_level out of a paragraph (#1073, pg006007)", async (templateName) => {
    const result = await render(templateName, [
      groupNode("pg006007_gp001", "paragraph", [
        leafNode("pg006007_n0053", "heading", "C O P E Signs"),
        leafNode("pg006007_n0054", "text", "Since Eddy is hearing impaired, COPE sometimes chat using LSB."),
        leafNode("pg006007_n0055", "text", "Can you spot the signs for volcano, ready and champion?"),
      ]),
    ])

    // A level-less `heading` leaf gets the template's <h2> fallback.
    expect(result.html).toContain(
      '<h2 class="adt-h2" data-id="pg006007_n0053">C O P E Signs</h2>' +
        '<p><span data-id="pg006007_n0054">Since Eddy is hearing impaired, COPE sometimes chat using LSB.</span> ' +
        '<span data-id="pg006007_n0055">Can you spot the signs for volcano, ready and champion?</span></p>',
    )
  })

  // A Storyboard role edit on a level-4 heading used to keep `headingLevel: 4`,
  // which no template tag could satisfy (#1090).
  function editedLevel4Heading(role: string): ContentNodeData[] {
    const nodes: ContentNodeData[] = [
      groupNode("pg001_gp001", "group", [
        { ...leafNode("pg001_tx001", "heading", "Did you know?"), headingLevel: 4 },
        leafNode("pg001_tx002", "text", "Lava is molten rock."),
      ]),
    ]
    return setLeafRole(nodes, "pg001_tx001", role)
  }

  it.each(templates)("%s renders a level-4 heading as-is (#1090 baseline)", async (templateName) => {
    const result = await render(templateName, editedLevel4Heading("heading"))
    expect(result.html).toContain('<h4 class="adt-h4" data-id="pg001_tx001">Did you know?</h4>')
  })

  it.each(templates)("%s renders a level-4 heading changed to text (#1090)", async (templateName) => {
    const result = await render(templateName, editedLevel4Heading("text"))
    expect(result.html).toContain('data-id="pg001_tx001"')
    expect(result.html).not.toMatch(/<h[1-6][^>]*>(?:(?!<\/h[1-6]>).)*Did you know\?/s)
  })

  it.each(templates)("%s renders a level-4 heading changed to subheading (#1090)", async (templateName) => {
    const result = await render(templateName, editedLevel4Heading("subheading"))
    expect(result.html).toContain('<h3 class="adt-h3" data-id="pg001_tx001">Did you know?</h3>')
  })

  it.each(templates)("%s hoists a nested heading before splitting its heading container (#847)", async (templateName) => {
    const result = await render(templateName, [
      groupNode("pg001_hd001", "heading", [
        leafNode("pg001_tx001", "chapter_title", "Unit 3"),
        groupNode("pg001_gp001", "paragraph", [leafNode("pg001_tx002", "subheading", "Our planet")]),
      ]),
    ])

    // normalizeHeadingPlacement must run first: splitting first leaves the
    // hoisted subheading inside the <h1>, and validation fails.
    expect(result.html).toContain(
      '<h1 class="adt-h1"><span data-id="pg001_tx001">Unit 3</span></h1>' +
        '<h3 class="adt-h3"><span data-id="pg001_tx002">Our planet</span></h3>',
    )
  })
})

describe("two_column_story.liquid", () => {
  const templatesDir = path.resolve(__dirname, "../../../../templates")

  it("renders heading leaves as <h2> with data-id", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "group", [
          leafNode("pg001_gp001_tx001", "heading", "Story heading"),
        ]),
      ],
    })
    const config = { ...templateConfig, templateName: "two_column_story" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain("<section")
    expect(result.html).not.toContain('role="article"')
    expect(result.html).toContain('<h2 class="adt-h2" data-id="pg001_gp001_tx001">Story heading</h2>')
  })

  it("splits images and text when both are present", async () => {
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "paragraph", [
          leafNode("pg001_gp001_tx001", "text", "Once upon a time"),
        ]),
        imageNode("pg001_ig001", "pg001_im001"),
      ],
      images: new Map([["pg001_im001", { base64: "base64data" }]]),
    })
    const config = { ...templateConfig, templateName: "two_column_story" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain('data-id="pg001_gp001_tx001"')
    expect(result.html).toContain('data-id="pg001_im001"')
  })

  it("aligns the story text to the start edge, not a physical side (#1131)", async () => {
    // A template-rendered section is stored as the template writes it, so a
    // physical `text-left` pins a right-to-left book's story text to the wrong
    // side. `text-start` is the left in LTR and the right in RTL.
    const engine = createTemplateEngine(templatesDir)
    const input = makeInput({
      nodes: [
        groupNode("pg001_gp001", "paragraph", [
          leafNode("pg001_gp001_tx001", "text", "ایک دفعہ کا ذکر ہے"),
        ]),
      ],
    })
    const config = { ...templateConfig, templateName: "two_column_story" }
    const result = await renderSectionTemplate(input, config, engine)

    expect(result.html).toContain("lg:text-start")
    expect(result.html).not.toMatch(/\btext-(left|right)\b/)
  })
})

describe("buildRenderContext image availability", () => {
  function section(nodes: ContentNodeData[]): PageSectioningSection {
    return {
      sectionId: "pg008_sec001",
      sectionType: "images_only",
      nodes,
      backgroundColor: "#ffffff",
      textColor: "#000000",
      pageNumber: 8,
      isPruned: false,
    }
  }

  it("drops image nodes whose bytes aren't available", () => {
    // Mirrors the stale-sectioning bug: the tree references `..._seg003_v1`
    // but image-filtering superseded it with the crop `..._seg003_v1_crop1`,
    // so only the crop has bytes in the images map. The orphaned node must be
    // dropped, not emitted as a base64-less ref (which crashes the prompt).
    const ctx = buildRenderContext(
      section([
        imageNode("pg008_n1", "pg008_im001_seg001_v1"),
        imageNode("pg008_n2", "pg008_im001_seg003_v1"), // orphaned — no bytes
      ]),
      new Map([
        ["pg008_im001_seg001_v1", { base64: "aaa" }],
        ["pg008_im001_seg003_v1_crop1", { base64: "bbb" }],
      ]),
      "book",
    )

    expect(ctx.image_refs.map((r) => r.image_id)).toEqual([
      "pg008_im001_seg001_v1",
    ])
    // Every emitted ref carries real bytes — never an undefined payload.
    expect(ctx.image_refs.every((r) => Boolean(r.image_base64))).toBe(true)
  })
})


it("renders captured templates after the original directory is removed", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "template-capture-"))
  try {
    fs.writeFileSync(path.join(dir, "main.liquid"), "Hello {% include 'part.html' %}")
    fs.writeFileSync(path.join(dir, "part.html"), "{{ name }}")
    const captured = captureLiquidSources(dir, { versioned: false, requests: [{ name: "main" }] })
    const expected = await createTemplateEngine(dir).render("main", { name: "reader" })
    fs.rmSync(dir, { recursive: true, force: true })
    expect(await createTemplateEngine(captured).render("main", { name: "reader" })).toBe(expected)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

it("rejects a versioned prompt capture in the template engine", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "template-capture-mode-"))
  try {
    fs.writeFileSync(path.join(dir, "main.liquid"), "main")
    const captured = captureLiquidSources(dir, { versioned: true, requests: [{ name: "main" }] })
    expect(() => createTemplateEngine(captured)).toThrow("Template engine requires a non-versioned capture")
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
