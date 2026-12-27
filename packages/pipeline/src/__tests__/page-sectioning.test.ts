import path from "node:path"
import fs from "node:fs"
import os from "node:os"
import { z } from "zod"
import { describe, expect, it } from "vitest"
import { DEFAULT_LLM_MODEL_ID } from "@adt/types"
import type { AppConfig } from "@adt/types"
import { createPromptEngine, createLLMModel, createProviderRegistry, type ProviderModule, type AnyProviderModule, type StructuredTextRequest } from "@adt/llm"
import type {
  GenerateObjectOptions,
  GenerateObjectResult,
  LLMModel,
} from "@adt/llm"
import {
  applyAutoRepairs,
  buildPageSectioningConfig,
  finalizePageSectioning,
  findSourceFidelityIssues,
  flattenTreeToText,
  runValidator,
  sectionPage,
  type PageSectioningConfig,
  type PageSectioningInput,
} from "../page-sectioning.js"

// ── Test helpers ────────────────────────────────────────────────

/** Minimal validator context for testing invariants. */
function makeCtx(overrides?: {
  structureKeys?: string[]
  roleKeys?: string[]
  sectionTypeKeys?: string[]
  availableImageIds?: string[]
  outlineEntries?: Map<
    string,
    { outlineId: string; level: number; styleClusterId: string; title: string }
  >
  mode?: "page" | "dynamic"
}) {
  return {
    structureKeys: new Set(
      overrides?.structureKeys ?? [
        "paragraph",
        "group",
        "image_group",
        "table_cell",
        "list",
      ]
    ),
    roleKeys: new Set(overrides?.roleKeys ?? ["heading", "text", "caption", "image"]),
    sectionTypeKeys: new Set(
      overrides?.sectionTypeKeys ?? ["text_only", "images_only"]
    ),
    availableImageIds: new Set(overrides?.availableImageIds ?? []),
    outlineEntries: overrides?.outlineEntries,
    mode: overrides?.mode,
  }
}

function makeInput(
  overrides?: Partial<PageSectioningInput>
): PageSectioningInput {
  return {
    pageId: "pg001",
    pageNumber: 1,
    text: "Page text",
    imageBase64: "base64img",
    availableImages: [],
    ...overrides,
  }
}

function makeConfig(
  overrides?: Partial<PageSectioningConfig>
): PageSectioningConfig {
  return {
    structureTypes: [{ key: "paragraph", description: "Paragraph" }],
    roleTypes: [{ key: "text", description: "Body text" }],
    sectionTypes: [{ key: "text_only", description: "Text only" }],
    prunedRoleTypes: [],
    prunedSectionTypes: [],
    disabledSectionTypes: [],
    promptName: "page_sectioning",
    refinementPromptName: "page_sectioning_refinement",
    modelId: "openai:gpt-5.4",
    maxRetries: 5,
    maxRefinements: 0,
    mode: "dynamic",
    ...overrides,
  }
}

// ── buildPageSectioningConfig ───────────────────────────────────

// SPEC-0003 retains #692's validator and the production LLM cache/retry path.
describe("By Page cache transport regression", () => {
  it("RAC-1: evicts historical multi-section cache, retries with feedback and reuses valid responses", async () => {
    const cacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "sectioning-cache-"))
    const requests: StructuredTextRequest[] = []
    const valid = {
      reasoning: "One page",
      sections: [{ section_type: "text_only", background_color: "#fff", text_color: "#000",
        page_number: 1, nodes: [{ role: "text", text: "Page text" }] }],
    }
    const provider: ProviderModule<Record<string, never>> = {
      manifest: {
        id: "sectioning-test", displayName: "Sectioning test", modalities: ["structured-text"],
        credentialFields: [], defaultModels: { "structured-text": "stub" },
        capabilities: { "structured-text": { strategies: ["native-schema"], recursiveSchemas: true, imageInput: true, temperature: false } },
      },
      credentialSchema: z.object({}),
      cacheFingerprint: () => ({ adapterVersion: "test-1", configurableOrigin: true }),
      createStructuredTextBackend: () => ({
        async generateStructured<T>(request: StructuredTextRequest) {
          requests.push(request)
          return { object: structuredClone(valid) as T, usage: { inputTokens: 1, outputTokens: 1 } }
        },
      }),
    }
    try {
      const llm = createLLMModel({
        modelId: "sectioning-test:stub", cacheDir, logLevel: "silent",
        registry: createProviderRegistry().register(provider as AnyProviderModule).freeze(),
        promptEngine: createPromptEngine(path.resolve(process.cwd(), "prompts")),
      })
      const config = makeConfig({ mode: "page", modelId: "sectioning-test:stub" })
      await sectionPage(makeInput(), config, llm)
      expect(requests).toHaveLength(1)
      const [cacheName] = fs.readdirSync(cacheDir)
      const cached = path.join(cacheDir, cacheName)
      fs.writeFileSync(cached, JSON.stringify({ ...valid, sections: [valid.sections[0], valid.sections[0]] }))
      expect((await sectionPage(makeInput(), config, llm)).sections).toHaveLength(1)
      expect(requests).toHaveLength(2)
      expect(JSON.stringify(requests[1].messages)).toContain("Page mode requires exactly one section")
      expect(fs.existsSync(cached)).toBe(false)
      // The retry has a feedback key; populate the original key once, then reuse it.
      await sectionPage(makeInput(), config, llm)
      expect(requests).toHaveLength(3)
      await sectionPage(makeInput(), config, llm)
      expect(requests).toHaveLength(3)
    } finally { fs.rmSync(cacheDir, { recursive: true, force: true }) }
  })
})

describe("buildPageSectioningConfig", () => {
  it("extracts structureTypes, roleTypes, and sectionTypes from AppConfig", () => {
    const appConfig: AppConfig = {
      role_types: { heading: "Heading", text: "Body" },
      structure_types: { paragraph: "Paragraph", group: "Group" },
      section_types: {
        text_only: "Text only",
        images_only: "Images only",
      },
    }

    const config = buildPageSectioningConfig(appConfig)
    expect(config.structureTypes).toEqual([
      { key: "paragraph", description: "Paragraph" },
      { key: "group", description: "Group" },
    ])
    expect(config.roleTypes).toEqual([
      { key: "heading", description: "Heading" },
      { key: "text", description: "Body" },
    ])
    expect(config.sectionTypes).toEqual([
      { key: "text_only", description: "Text only" },
      { key: "images_only", description: "Images only" },
    ])
  })

  it("excludes disabled_section_types from sectionTypes", () => {
    const appConfig: AppConfig = {
      role_types: { text: "Body" },
      structure_types: { paragraph: "Paragraph" },
      section_types: {
        text_only: "Text only",
        images_only: "Images only",
        credits: "Credits",
      },
      disabled_section_types: ["images_only"],
    }

    const config = buildPageSectioningConfig(appConfig)
    expect(config.sectionTypes).toEqual([
      { key: "text_only", description: "Text only" },
      { key: "credits", description: "Credits" },
    ])
    expect(config.disabledSectionTypes).toEqual(["images_only"])
  })

  it("hides all activity_* section types when generate_activities is false", () => {
    const appConfig: AppConfig = {
      role_types: { text: "Body" },
      structure_types: { paragraph: "Paragraph" },
      section_types: {
        text_only: "Text only",
        activity_multiple_choice: "MCQ",
        activity_other: "Other activity",
      },
      generate_activities: false,
    }

    const config = buildPageSectioningConfig(appConfig)
    // activity_* types (including activity_other, which has no render strategy)
    // are excluded by the prefix rule — not a hand-maintained list.
    expect(config.sectionTypes).toEqual([{ key: "text_only", description: "Text only" }])
  })

  it("keeps activity types when generate_activities is not false", () => {
    const appConfig: AppConfig = {
      role_types: { text: "Body" },
      structure_types: { paragraph: "Paragraph" },
      section_types: { text_only: "Text only", activity_multiple_choice: "MCQ" },
    }

    const config = buildPageSectioningConfig(appConfig)
    expect(config.sectionTypes.map((t) => t.key)).toEqual(["text_only", "activity_multiple_choice"])
  })

  it("carries through pruned_role_types and pruned_section_types", () => {
    const appConfig: AppConfig = {
      role_types: { page_number: "Page number", text: "Body" },
      structure_types: { paragraph: "Paragraph" },
      section_types: { text_only: "Text", credits: "Credits" },
      pruned_role_types: ["page_number"],
      pruned_section_types: ["credits"],
    }

    const config = buildPageSectioningConfig(appConfig)
    expect(config.prunedRoleTypes).toEqual(["page_number"])
    expect(config.prunedSectionTypes).toEqual(["credits"])
  })

  it("AC-1: applies defaults when page_sectioning is not specified", () => {
    const appConfig: AppConfig = {
      role_types: { text: "Body" },
      structure_types: { paragraph: "Paragraph" },
    }

    const config = buildPageSectioningConfig(appConfig)
    expect(config.promptName).toBe("page_sectioning")
    expect(config.modelId).toBe(DEFAULT_LLM_MODEL_ID)
    expect(config.maxRetries).toBe(5)
    expect(config.maxRefinements).toBe(0)
  })

  it("uses page_sectioning overrides when provided", () => {
    const appConfig: AppConfig = {
      role_types: { text: "Body" },
      structure_types: { paragraph: "Paragraph" },
      page_sectioning: {
        prompt: "custom_sectioning",
        model: "openai:gpt-4.1-mini",
        max_retries: 7,
        max_refinements: 2,
      },
    }

    const config = buildPageSectioningConfig(appConfig)
    expect(config.promptName).toBe("custom_sectioning")
    expect(config.modelId).toBe("openai:gpt-4.1-mini")
    expect(config.maxRetries).toBe(7)
    expect(config.maxRefinements).toBe(2)
  })

  it("defaults mode to dynamic when not set", () => {
    const appConfig: AppConfig = {
      role_types: { text: "Body" },
      structure_types: { paragraph: "Paragraph" },
    }
    expect(buildPageSectioningConfig(appConfig).mode).toBe("dynamic")
  })

  it("propagates mode from page_sectioning.mode", () => {
    const appConfig: AppConfig = {
      role_types: { text: "Body" },
      structure_types: { paragraph: "Paragraph" },
      page_sectioning: { mode: "page" },
    }
    expect(buildPageSectioningConfig(appConfig).mode).toBe("page")
  })
})

describe("page sectioning prompt", () => {
  it("makes outline-linked role assignment override wording and visual heuristics", async () => {
    const promptEngine = createPromptEngine(path.join(process.cwd(), "prompts"))
    const messages = await promptEngine.renderPrompt("page_sectioning", {
      structure_types: [],
      role_types: [],
      section_types: [],
      book_outline: {
        entries: [{
          outlineId: "outline-001",
          title: "CAPÍTULO 1",
          level: 2,
          kind: "chapter",
          styleClusterId: "toc-chapter",
        }],
        ancestors: [],
      },
      mode: "page",
    })
    const text = messages
      .flatMap((message) => typeof message.content === "string"
        ? [message.content]
        : message.content.filter((part) => part.type === "text").map((part) => part.text))
      .join("\n")

    expect(text).toContain("role mapping is mechanical")
    expect(text).toContain("still uses `section_heading`")
    expect(text).toContain("TOC navigation rows are list/link content")
    expect(text).toContain("never `chapter_title`")
  })
})

// ── runValidator ────────────────────────────────────────────────

describe("runValidator", () => {
  it("requires exactly one section in page mode", () => {
    const result = runValidator(
      {
        reasoning: "Split the page",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "text", text: "First" }],
          },
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "text", text: "Second" }],
          },
        ],
      },
      makeCtx({ mode: "page" }),
    )

    expect(result.valid).toBe(false)
    expect(result.errors).toContain(
      "Page mode requires exactly one section, but the response contains 2. Merge all page content into one section."
    )
  })

  it("accepts a simple section with a leaf-only node", () => {
    const result = runValidator(
      {
        reasoning: "ok",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "text", text: "Hello" }],
          },
        ],
      },
      makeCtx()
    )
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  it("reports error when node has both structure and role", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              {
                structure: "paragraph",
                role: "text",
                text: "oops",
              },
            ],
          },
        ],
      },
      makeCtx()
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(/cannot set both "structure" and "role"/)
  })

  it("reports error when node has neither structure nor role", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ text: "orphan" }],
          },
        ],
      },
      makeCtx()
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(/every node must have either/)
  })

  it("reports error when a non-image_group/table_cell container has no children", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ structure: "paragraph" }],
          },
        ],
      },
      makeCtx()
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(/"paragraph" must have children/)
  })

  it("accepts empty table_cell and a bare image leaf", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              { structure: "table_cell" },
              { role: "image", image_id: "pg001_im001" },
            ],
          },
        ],
      },
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(true)
  })

  it("accepts an image_group with an image leaf plus a caption", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              {
                structure: "image_group",
                children: [
                  { role: "image", image_id: "pg001_im001" },
                  { role: "caption", text: "A caption." },
                ],
              },
            ],
          },
        ],
      },
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(true)
  })

  it("reports error when image_group lacks an image leaf", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ structure: "image_group" }],
          },
        ],
      },
      makeCtx()
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(
      /image_group's first child must be a leaf with role "image"/
    )
  })

  it("reports error when image_group contains only an image leaf (standalone should be bare)", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              {
                structure: "image_group",
                children: [{ role: "image", image_id: "pg001_im001" }],
              },
            ],
          },
        ],
      },
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(
      /image_group must contain the image leaf plus at least one associated content leaf/
    )
  })

  it("reports error when image_group's first child is not an image leaf", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              {
                structure: "image_group",
                children: [
                  { role: "caption", text: "A caption." },
                  { role: "image", image_id: "pg001_im001" },
                ],
              },
            ],
          },
        ],
      },
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(
      /image_group's first child must be a leaf with role "image"/
    )
  })

  it("reports error when image leaf's image_id is not available", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "image", image_id: "pg001_im999" }],
          },
        ],
      },
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(
      /"pg001_im999" is not one of the available image IDs/
    )
  })

  it("reports error when same image_id appears twice", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              { role: "image", image_id: "pg001_im001" },
              { role: "image", image_id: "pg001_im001" },
            ],
          },
        ],
      },
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(/already placed elsewhere/)
  })

  it("allows available images to be omitted when not relevant to the page", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "text", text: "Hi" }],
          },
        ],
      },
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
  })

  it("reports error on unknown section_type", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "bogus_type",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "text", text: "Hi" }],
          },
        ],
      },
      makeCtx()
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(/invalid section_type "bogus_type"/)
  })

  it("reports error on unknown structure", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              {
                structure: "bogus_container",
                children: [{ role: "text", text: "Hi" }],
              },
            ],
          },
        ],
      },
      makeCtx()
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(/invalid value "bogus_container"/)
  })

  it("reports error on unknown role", () => {
    const result = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "bogus_role", text: "Hi" }],
          },
        ],
      },
      makeCtx()
    )
    expect(result.valid).toBe(false)
    expect(result.errors.join("\n")).toMatch(/invalid value "bogus_role"/)
  })

  it("enforces authoritative H1-H6 outline metadata", () => {
    const outlineEntries = new Map([
      [
        "outline-004",
        {
          outlineId: "outline-004",
          level: 4,
          styleClusterId: "minor-heading",
          title: "Try this",
        },
      ],
    ])
    const valid = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              {
                role: "heading",
                text: "Try this",
                heading_level: 4,
                outline_entry_id: "outline-004",
                heading_style_cluster_id: "minor-heading",
              },
            ],
          },
        ],
      },
      makeCtx({ outlineEntries }),
    )
    expect(valid).toEqual({ valid: true, errors: [] })

    const invalid = runValidator(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              {
                role: "subheading",
                text: "Try this",
                heading_level: 4,
                outline_entry_id: "outline-004",
                heading_style_cluster_id: "minor-heading",
              },
            ],
          },
        ],
      },
      makeCtx({
        roleKeys: ["heading", "subheading", "text", "caption", "image"],
        outlineEntries,
      }),
    )
    expect(invalid.valid).toBe(false)
    expect(invalid.errors.join(" ")).toContain('outline level 4 requires role "heading"')
  })
})

// ── finalizePageSectioning ──────────────────────────────────────

describe("finalizePageSectioning", () => {
  it("assigns sequential nodeId per page in DFS order", () => {
    const input = makeInput()
    const config = makeConfig()
    const output = finalizePageSectioning(
      {
        reasoning: "ok",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              {
                structure: "paragraph",
                children: [
                  { role: "text", text: "First" },
                  { role: "text", text: "Second" },
                ],
              },
              { role: "text", text: "Third" },
            ],
          },
        ],
      },
      input,
      config
    )

    const [para, third] = output.sections[0].nodes
    expect(para.nodeId).toBe("pg001_n0001")
    expect(para.children?.[0].nodeId).toBe("pg001_n0002")
    expect(para.children?.[1].nodeId).toBe("pg001_n0003")
    expect(third.nodeId).toBe("pg001_n0004")
  })

  it("assigns sectionId per section index", () => {
    const output = finalizePageSectioning(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "text", text: "A" }],
          },
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "text", text: "B" }],
          },
        ],
      },
      makeInput(),
      makeConfig()
    )
    expect(output.sections[0].sectionId).toBe("pg001_sec001")
    expect(output.sections[1].sectionId).toBe("pg001_sec002")
  })

  it("marks leaf isPruned when role is in prunedRoleTypes", () => {
    const output = finalizePageSectioning(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              { role: "text", text: "Keep" },
              { role: "page_number", text: "42" },
            ],
          },
        ],
      },
      makeInput(),
      makeConfig({ prunedRoleTypes: ["page_number"] })
    )
    const leaves = output.sections[0].nodes
    expect(leaves[0].isPruned).toBe(false)
    expect(leaves[1].isPruned).toBe(true)
  })

  it("marks section isPruned when sectionType is in prunedSectionTypes", () => {
    const output = finalizePageSectioning(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "text", text: "Keep" }],
          },
          {
            section_type: "credits",
            background_color: "#fff",
            text_color: "#000",
            page_number: null,
            nodes: [{ role: "text", text: "Drop" }],
          },
        ],
      },
      makeInput(),
      makeConfig({ prunedSectionTypes: ["credits"] })
    )
    expect(output.sections[0].isPruned).toBe(false)
    expect(output.sections[1].isPruned).toBe(true)
  })
})

// ── flattenTreeToText ───────────────────────────────────────────

describe("flattenTreeToText", () => {
  it("concatenates non-pruned leaf text in reading order", () => {
    const output = finalizePageSectioning(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              {
                structure: "paragraph",
                children: [
                  { role: "text", text: "Hello" },
                  { role: "text", text: "world" },
                ],
              },
              { role: "text", text: "!" },
            ],
          },
        ],
      },
      makeInput(),
      makeConfig()
    )
    expect(flattenTreeToText(output)).toBe("Hello world !")
  })

  it("skips pruned leaves", () => {
    const output = finalizePageSectioning(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [
              { role: "text", text: "Keep" },
              { role: "page_number", text: "42" },
            ],
          },
        ],
      },
      makeInput(),
      makeConfig({ prunedRoleTypes: ["page_number"] })
    )
    expect(flattenTreeToText(output)).toBe("Keep")
  })

  it("skips pruned sections entirely", () => {
    const output = finalizePageSectioning(
      {
        reasoning: "",
        sections: [
          {
            section_type: "text_only",
            background_color: "#fff",
            text_color: "#000",
            page_number: 1,
            nodes: [{ role: "text", text: "Body" }],
          },
          {
            section_type: "credits",
            background_color: "#fff",
            text_color: "#000",
            page_number: null,
            nodes: [{ role: "text", text: "Credits copy" }],
          },
        ],
      },
      makeInput(),
      makeConfig({ prunedSectionTypes: ["credits"] })
    )
    expect(flattenTreeToText(output)).toBe("Body")
  })
})

// ── sectionPage ─────────────────────────────────────────────────

describe("sectionPage", () => {
  it("throws when structureTypes is empty", async () => {
    const fakeLlm = makeFakeLlm(() => ({ reasoning: "", sections: [] }))
    await expect(
      sectionPage(
        makeInput(),
        makeConfig({ structureTypes: [] }),
        fakeLlm
      )
    ).rejects.toThrow("No structure types configured")
  })

  it("throws when roleTypes is empty", async () => {
    const fakeLlm = makeFakeLlm(() => ({ reasoning: "", sections: [] }))
    await expect(
      sectionPage(makeInput(), makeConfig({ roleTypes: [] }), fakeLlm)
    ).rejects.toThrow("No role types configured")
  })

  it("throws when sectionTypes is empty", async () => {
    const fakeLlm = makeFakeLlm(() => ({ reasoning: "", sections: [] }))
    await expect(
      sectionPage(makeInput(), makeConfig({ sectionTypes: [] }), fakeLlm)
    ).rejects.toThrow("No section types configured")
  })

  it("happy path: returns finalized tree with assigned IDs", async () => {
    const fakeLlm = makeFakeLlm(() => ({
      reasoning: "Grouped content",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            {
              structure: "paragraph",
              children: [{ role: "text", text: "Hello" }],
            },
          ],
        },
      ],
    }))

    const output = await sectionPage(makeInput(), makeConfig(), fakeLlm)

    expect(output.reasoning).toBe("Grouped content")
    expect(output.sections).toHaveLength(1)
    expect(output.sections[0].sectionId).toBe("pg001_sec001")
    expect(output.sections[0].sectionType).toBe("text_only")
    expect(output.sections[0].nodes[0].nodeId).toBe("pg001_n0001")
    expect(output.sections[0].nodes[0].structure).toBe("paragraph")
    expect(output.sections[0].nodes[0].children?.[0].nodeId).toBe("pg001_n0002")
    expect(output.sections[0].nodes[0].children?.[0].text).toBe("Hello")
  })

  it("passes book context to sectioning and persists authoritative heading metadata", async () => {
    let capturedContext: Record<string, unknown> | undefined
    const fakeLlm: LLMModel = {
      generateObject: async <T>(opts: GenerateObjectOptions) => {
        capturedContext = opts.context
        return {
          object: {
            reasoning: "Matched the chapter title.",
            sections: [
              {
                section_type: "text_only",
                background_color: "#fff",
                text_color: "#000",
                page_number: 1,
                nodes: [
                  {
                    role: "chapter_title",
                    text: "Chapter One",
                    heading_level: 1,
                    outline_entry_id: "outline-001",
                    heading_style_cluster_id: "chapter-style",
                  },
                ],
              },
            ],
          } as T,
        }
      },
    }
    const outline = {
      entries: [
        {
          outlineId: "outline-001",
          title: "Chapter One",
          level: 1,
          kind: "chapter" as const,
          pageId: "pg001",
          pageNumber: 1,
          sourceCandidateIds: ["pg001_hc001"],
          parentId: null,
          styleClusterId: "chapter-style",
          confidence: 0.98,
        },
      ],
      ancestors: [],
      styleClusters: [
        { styleClusterId: "chapter-style", description: "Large title", level: 1 },
      ],
    }

    const result = await sectionPage(
      makeInput({ outline }),
      makeConfig({
        roleTypes: [
          { key: "chapter_title", description: "Chapter title" },
          { key: "text", description: "Body" },
        ],
      }),
      fakeLlm,
    )

    expect(capturedContext?.book_outline).toEqual(outline)
    expect(result.sections[0].nodes[0]).toMatchObject({
      role: "chapter_title",
      headingLevel: 1,
      outlineEntryId: "outline-001",
      headingStyleClusterId: "chapter-style",
    })
  })

  it("wires page mode into the initial generation validator", async () => {
    const invalidTree = {
      reasoning: "Split the page",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [{ role: "text", text: "First" }],
        },
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [{ role: "text", text: "Second" }],
        },
      ],
    }
    const validTree = {
      ...invalidTree,
      reasoning: "Merged the page",
      sections: invalidTree.sections.slice(0, 1),
    }

    const fakeLlm: LLMModel = {
      generateObject: async <T>(opts: GenerateObjectOptions) => {
        if (opts.prompt === "page_sectioning") {
          expect(opts.validate?.(invalidTree, opts.context ?? {})).toEqual({
            valid: false,
            errors: [
              "Page mode requires exactly one section, but the response contains 2. Merge all page content into one section.",
            ],
          })
          return { object: validTree as T }
        }
        return {
          object: {
            approved: true,
            reasoning: "Looks good.",
            nodes_and_sections: null,
          } as T,
        }
      },
    }

    const output = await sectionPage(
      makeInput(),
      makeConfig({ mode: "page" }),
      fakeLlm,
    )

    expect(output.reasoning).toBe("Merged the page")
    expect(output.sections).toHaveLength(1)
  })

  it("AC-17: tells both sectioning prompts the page direction of a book with a right-to-left language, and nothing otherwise", async () => {
    const tree = {
      reasoning: "ok",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [{ structure: "paragraph", children: [{ role: "text", text: "متن" }] }],
        },
      ],
    }
    const seen: Array<[string, unknown]> = []
    const fakeLlm: LLMModel = {
      generateObject: async <T>(opts: GenerateObjectOptions) => {
        seen.push([opts.prompt, opts.context?.page_direction])
        const object = opts.prompt === "page_sectioning" ? tree : { approved: true, reasoning: "ok", nodes_and_sections: null }
        return { object: object as T } as GenerateObjectResult<T>
      },
    }
    for (const pageDirection of ["rtl", "ltr", undefined] as const) {
      await sectionPage(makeInput({ pageDirection }), makeConfig({ maxRefinements: 1 }), fakeLlm)
    }
    expect(seen).toEqual([
      ["page_sectioning", "rtl"],
      ["page_sectioning_refinement", "rtl"],
      ["page_sectioning", "ltr"],
      ["page_sectioning_refinement", "ltr"],
      ["page_sectioning", ""],
      ["page_sectioning_refinement", ""],
    ])
  })

  it("adopts reviewer's replacement tree when reviewer rejects then proposes valid replacement", async () => {
    const initialTree = {
      reasoning: "Initial draft",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [{ role: "text", text: "Initial" }],
        },
      ],
    }
    const replacementTree = {
      reasoning: "Reviewer rewrote it",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [{ role: "text", text: "Refined" }],
        },
      ],
    }

    let refinementCallCount = 0
    const fakeLlm: LLMModel = {
      generateObject: async <T>(opts: GenerateObjectOptions) => {
        if (opts.prompt === "page_sectioning") {
          return { object: initialTree as T }
        }
        // refinement
        refinementCallCount++
        if (refinementCallCount === 1) {
          return {
            object: {
              approved: false,
              reasoning: "Needs clearer wording.",
              nodes_and_sections: replacementTree,
            } as T,
          }
        }
        return {
          object: {
            approved: true,
            reasoning: "Looks good now.",
            nodes_and_sections: null,
          } as T,
        }
      },
    }

    const output = await sectionPage(
      makeInput(),
      makeConfig({ maxRefinements: 2 }),
      fakeLlm
    )

    expect(refinementCallCount).toBe(2)
    expect(output.reasoning).toBe("Reviewer rewrote it")
    expect(output.sections[0].nodes[0].text).toBe("Refined")
  })
})

// ── applyAutoRepairs ────────────────────────────────────────────

describe("applyAutoRepairs", () => {
  it("unwraps an image_group containing only an image leaf into a bare image leaf", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            {
              structure: "image_group",
              children: [{ role: "image", image_id: "pg001_im001" }],
            },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    expect(raw.sections[0].nodes).toEqual([
      { role: "image", image_id: "pg001_im001" },
    ])
  })

  it("reorders an image_group so the image leaf is the first child", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            {
              structure: "image_group",
              children: [
                { role: "caption", text: "Figure 1." },
                { role: "image", image_id: "pg001_im001" },
              ],
            },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    const ig = raw.sections[0].nodes[0] as {
      children: Array<{ role: string; text?: string; image_id?: string }>
    }
    expect(ig.children[0].role).toBe("image")
    expect(ig.children[1].role).toBe("caption")
  })

  it("moves a container's text into a leading text leaf when both text and children are present", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            {
              structure: "paragraph",
              text: "Title text",
              children: [{ role: "text", text: "Body" }],
            },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    const para = raw.sections[0].nodes[0] as {
      structure: string
      text: string | null
      children: Array<{ role: string; text: string }>
    }
    expect(para.text).toBeNull()
    expect(para.children[0]).toEqual({ role: "text", text: "Title text" })
    expect(para.children[1]).toEqual({ role: "text", text: "Body" })
  })

  it("splits a single-letter-row leaf into one leaf per letter (crossword cells)", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            {
              structure: "activity",
              children: [
                { role: "activity_fill_in_the_blank", text: "R E C E T A S" },
              ],
            },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    const activity = raw.sections[0].nodes[0] as {
      children: Array<{ role: string; text: string }>
    }
    expect(activity.children).toHaveLength(7)
    expect(activity.children.map((c) => c.text)).toEqual([
      "R",
      "E",
      "C",
      "E",
      "T",
      "A",
      "S",
    ])
    expect(activity.children.every((c) => c.role === "activity_fill_in_the_blank")).toBe(true)
  })

  it("does not split a single-leaf single-blank line like 'Nombre: ___'", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            { role: "activity_fill_in_the_blank", text: "Nombre: ___" },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    expect(raw.sections[0].nodes).toHaveLength(1)
    expect(
      (raw.sections[0].nodes[0] as { text: string }).text
    ).toBe("Nombre: ___")
  })

  it("does not split a normal multi-word sentence", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [{ role: "text", text: "Hola mundo" }],
        },
      ],
    }
    applyAutoRepairs(raw)
    expect(raw.sections[0].nodes).toHaveLength(1)
  })

  it("repaired tree passes the validator (image_group unwrap)", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            {
              structure: "image_group",
              children: [{ role: "image", image_id: "pg001_im001" }],
            },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    const result = runValidator(
      raw,
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(true)
  })

  it("repaired tree passes the validator (image_group reorder)", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            {
              structure: "image_group",
              children: [
                { role: "caption", text: "Figure 1." },
                { role: "image", image_id: "pg001_im001" },
              ],
            },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    const result = runValidator(
      raw,
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(true)
  })

  it("keeps image first when image_group has both text and children (repair ordering)", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            {
              structure: "image_group",
              text: "Title overlay",
              children: [
                { role: "image", image_id: "pg001_im001" },
                { role: "caption", text: "A caption." },
              ],
            },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    const ig = raw.sections[0].nodes[0] as {
      structure: string
      text: string | null
      children: Array<{ role: string; text?: string; image_id?: string }>
    }
    expect(ig.text).toBeNull()
    expect(ig.children[0].role).toBe("image")
    const result = runValidator(
      raw,
      makeCtx({ availableImageIds: ["pg001_im001"] })
    )
    expect(result.valid).toBe(true)
  })

  it("recurses into nested children (image_group inside a paragraph)", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            {
              structure: "paragraph",
              children: [
                {
                  structure: "image_group",
                  children: [{ role: "image", image_id: "pg001_im001" }],
                },
              ],
            },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    const para = raw.sections[0].nodes[0] as {
      children: Array<{ role?: string; image_id?: string; structure?: string }>
    }
    expect(para.children).toHaveLength(1)
    expect(para.children[0]).toEqual({ role: "image", image_id: "pg001_im001" })
  })

  it("canonicalizes the invented \"boxed_text\" structure to \"panel\" (at any depth)", () => {
    const raw = {
      reasoning: "",
      sections: [
        {
          section_type: "text_only",
          background_color: "#fff",
          text_color: "#000",
          page_number: 1,
          nodes: [
            { structure: "boxed_text", children: [{ role: "text", text: "Note." }] },
            {
              structure: "group",
              children: [
                { structure: "boxed_text", children: [{ role: "text", text: "Tip." }] },
              ],
            },
          ],
        },
      ],
    }
    applyAutoRepairs(raw)
    const nodes = raw.sections[0].nodes as Array<{
      structure: string
      children: Array<{ structure?: string }>
    }>
    expect(nodes[0].structure).toBe("panel")
    expect(nodes[1].children[0].structure).toBe("panel")
  })
})

describe("applyAutoRepairs vocabulary and outline repairs", () => {
  const ctx = makeCtx({
    structureKeys: ["group", "paragraph", "heading", "image_group", "activity_option"],
    roleKeys: ["chapter_title", "section_heading", "subheading", "heading", "text", "math", "image", "footer", "page_number"],
    availableImageIds: ["pg001_im001"],
    outlineEntries: new Map([
      ["outline-002", { outlineId: "outline-002", level: 2, styleClusterId: "sc_h2", title: "EXERCÍCIOS RESOLVIDOS" }],
      ["outline-003", { outlineId: "outline-003", level: 3, styleClusterId: "sc_h3", title: "CONECTIVOS" }],
    ]),
    mode: "dynamic",
  })
  const vocabularyCtx = { ...ctx, outlineEntries: undefined }
  const result = (nodes: unknown[]) => ({
    reasoning: "",
    sections: [{ section_type: "text_only", background_color: "#fff", text_color: "#000", page_number: 1, nodes }],
  })

  it("turns a structure key used as a role into a container", () => {
    const raw = result([
      { role: "group", children: [{ role: "footer", text: "Coleção Estudo" }, { role: "page_number", text: "4" }] },
      { role: "heading", children: [{ role: "subheading", text: "Exemplos" }] },
    ])
    applyAutoRepairs(raw, vocabularyCtx)
    expect(raw.sections[0].nodes).toMatchObject([
      { structure: "group", role: null },
      { structure: "heading", role: null, children: [{ role: "subheading", text: "Exemplos" }] },
    ])
    expect(runValidator(raw, vocabularyCtx)).toEqual({ valid: true, errors: [] })
  })

  it("wraps a text-bearing leaf whose role exists only as a structure", () => {
    const raw = result([{ role: "activity_option", text: "C) 4" }])
    applyAutoRepairs(raw, ctx)
    expect(raw.sections[0].nodes).toEqual([{ structure: "activity_option", children: [{ role: "text", text: "C) 4" }] }])
  })

  it("turns a role key used as a structure into a leaf", () => {
    const raw = result([
      { structure: "subheading", text: "Exemplos" },
      { structure: "image", image_id: "pg001_im001" },
      { structure: "subheading", children: [{ role: "text", text: "Definição" }] },
    ])
    applyAutoRepairs(raw, vocabularyCtx)
    expect(raw.sections[0].nodes).toMatchObject([
      { role: "subheading", structure: null, text: "Exemplos" },
      { role: "image", structure: null, image_id: "pg001_im001" },
      { role: "subheading", text: "Definição", children: null },
    ])
    expect(runValidator(raw, vocabularyCtx)).toEqual({ valid: true, errors: [] })
  })

  it("takes role, level and style cluster from the linked outline entry", () => {
    const raw = result([
      { role: "chapter_title", text: "EXERCÍCIOS RESOLVIDOS", heading_level: 2, outline_entry_id: "outline-002", heading_style_cluster_id: "sc_other" },
      { role: "section_heading", text: "CONECTIVOS", heading_level: 3, outline_entry_id: "outline-003" },
    ])
    applyAutoRepairs(raw, ctx)
    expect(raw.sections[0].nodes).toMatchObject([
      { role: "section_heading", heading_level: 2, heading_style_cluster_id: "sc_h2" },
      { role: "subheading", heading_level: 3, heading_style_cluster_id: "sc_h3" },
    ])
    expect(runValidator(raw, ctx)).toEqual({ valid: true, errors: [] })
  })

  it("leaves an outline link on a non-heading role for the model to resolve", () => {
    const raw = result([{ role: "text", text: "CONECTIVOS", heading_level: 1, outline_entry_id: "outline-003" }])
    applyAutoRepairs(raw, ctx)
    expect(raw.sections[0].nodes[0]).toMatchObject({ role: "text", heading_level: 1, outline_entry_id: "outline-003" })
  })

  it("drops an outline id the page outline does not list", () => {
    const raw = result([{ role: "chapter_title", text: "MATEMÁTICA", heading_level: 1, outline_entry_id: "outline-019" }])
    applyAutoRepairs(raw, ctx)
    expect(raw.sections[0].nodes[0]).toMatchObject({ role: "chapter_title", heading_level: 1, outline_entry_id: null })
  })

  it("keeps vocabulary untouched without a repair context", () => {
    const raw = result([{ role: "group", children: [{ role: "text", text: "a" }] }])
    applyAutoRepairs(raw)
    expect(raw.sections[0].nodes[0]).toEqual({ role: "group", children: [{ role: "text", text: "a" }] })
  })
})

// ── Shared fake LLM helper ──────────────────────────────────────

/** Fake LLM that routes on prompt name: initial prompts get the tree builder,
 * refinement prompts get approved=true by default. */
function makeFakeLlm(
  initialBuilder: () => { reasoning: string; sections: unknown[] }
): LLMModel {
  return {
    generateObject: async <T>(opts: GenerateObjectOptions) => {
      if (opts.prompt === "page_sectioning") {
        return {
          object: initialBuilder() as T,
        } as GenerateObjectResult<T>
      }
      // page_sectioning_refinement (or anything else): approve.
      return {
        object: {
          approved: true,
          reasoning: "Looks good.",
          nodes_and_sections: null,
        } as T,
      } as GenerateObjectResult<T>
    },
  }
}

function makeSentences(count: number): string[] {
  const slots = ["ka", "le", "mi", "no", "pu", "ra", "se", "ti"]
  const suffix = (index: number) =>
    String.fromCharCode(97 + (index % 26)) + String.fromCharCode(97 + Math.floor(index / 26))
  return Array.from(
    { length: count },
    (_, index) => `${slots.map((slot) => `${slot}${suffix(index)}zo`).join(" ")}.`,
  )
}

function makeTextSection(texts: string[]) {
  return {
    section_type: "text_only",
    background_color: "#ffffff",
    text_color: "#000000",
    page_number: 1,
    nodes: [{ structure: "paragraph", children: texts.map((text) => ({ role: "text", text })) }],
  }
}

describe("findSourceFidelityIssues", () => {
  const sentences = makeSentences(40)
  const pageText = sentences.join("\n")

  it("accepts a tree that carries every sentence of the page", () => {
    expect(
      findSourceFidelityIssues(pageText, { reasoning: "", sections: [makeTextSection(sentences)] }),
    ).toEqual([])
  })

  it("reports a passage that the tree dropped", () => {
    const kept = [...sentences.slice(0, 10), ...sentences.slice(22)]
    const issues = findSourceFidelityIssues(pageText, {
      reasoning: "",
      sections: [makeTextSection(kept)],
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toContain("missing text that is printed on the page")
  })

  it("tolerates words hyphenated across lines and one sentence left inside a figure", () => {
    const hyphenated = pageText.replace(/ mi/g, " m-\ni")
    const withoutOneSentence = sentences.filter((_, index) => index !== 7)
    expect(
      findSourceFidelityIssues(hyphenated, {
        reasoning: "",
        sections: [makeTextSection(withoutOneSentence)],
      }),
    ).toEqual([])
  })

  it("skips the coverage check on pages with little or no selectable text", () => {
    expect(
      findSourceFidelityIssues("12", { reasoning: "", sections: [makeTextSection(["Scanned page text."])] }),
    ).toEqual([])
  })

  it("reports a sentence the tree repeats more often than the page prints it", () => {
    const issues = findSourceFidelityIssues(pageText, {
      reasoning: "",
      sections: [makeTextSection([...sentences, sentences[3]])],
    })
    expect(issues).toHaveLength(1)
    expect(issues[0]).toContain("appears 2 times in the tree")
  })

  it("allows a sentence the page itself prints twice", () => {
    const repeatedPage = `${pageText}\n${sentences[3]}`
    expect(
      findSourceFidelityIssues(repeatedPage, {
        reasoning: "",
        sections: [makeTextSection([...sentences, sentences[3]])],
      }),
    ).toEqual([])
  })

  it("accepts two adjacent printed lines that differ only by a number", () => {
    const first = "Dribble the basketball from 3 point line towards spot 1 near the center cone."
    const second = "Dribble the basketball from 3 point line towards spot 2 near the center cone."
    const page = [...sentences.slice(0, 10), first, second, ...sentences.slice(10)].join("\n")
    expect(
      findSourceFidelityIssues(page, {
        reasoning: "",
        sections: [makeTextSection([...sentences.slice(0, 10), first, second, ...sentences.slice(10)])],
      }),
    ).toEqual([])
  })
})

describe("sectionPage source fidelity retries", () => {
  const sentences = makeSentences(40)
  const pageText = sentences.join("\n")
  const lossy = { reasoning: "lossy", sections: [makeTextSection(sentences.slice(0, 5))] }
  const complete = { reasoning: "complete", sections: [makeTextSection(sentences)] }

  function makeValidatingLlm(responses: Array<{ reasoning: string; sections: unknown[] }>) {
    const rejections: string[][] = []
    const llm: LLMModel = {
      generateObject: async <T>(opts: GenerateObjectOptions) => {
        for (const response of responses) {
          const candidate = structuredClone(response)
          const check = opts.validate
            ? opts.validate(candidate, opts.context ?? {})
            : { valid: true, errors: [] }
          if (check.valid) return { object: candidate as T } as GenerateObjectResult<T>
          rejections.push(check.errors)
        }
        throw new Error("validation failed on every attempt")
      },
    }
    return { llm, rejections }
  }

  it("retries with feedback when the first tree drops most of the page", async () => {
    const { llm, rejections } = makeValidatingLlm([lossy, complete])
    const output = await sectionPage(makeInput({ text: pageText }), makeConfig(), llm)
    expect(output.reasoning).toBe("complete")
    expect(rejections).toHaveLength(1)
    expect(rejections[0][0]).toContain("missing text that is printed on the page")
  })

  it("stops rejecting for fidelity after two attempts so the page is never lost", async () => {
    const { llm, rejections } = makeValidatingLlm([lossy, lossy, lossy])
    const output = await sectionPage(makeInput({ text: pageText }), makeConfig(), llm)
    expect(output.reasoning).toBe("lossy")
    expect(rejections).toHaveLength(2)
  })

  it("does not spend a retry on fidelity when only one retry is configured", async () => {
    const { llm, rejections } = makeValidatingLlm([lossy])
    const output = await sectionPage(makeInput({ text: pageText }), makeConfig({ maxRetries: 1 }), llm)
    expect(output.reasoning).toBe("lossy")
    expect(rejections).toHaveLength(0)
  })
})
