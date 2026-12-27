import { describe, expect, it } from "vitest"
import type { LLMModel } from "@adt/llm"
import { DEFAULT_TYPOGRAPHY } from "@adt/types"
import { renderSectionLlm } from "../render-llm.js"
import type { RenderConfig, RenderSectionInput } from "../web-rendering.js"

// Golden calls were recorded from the unmodified renderer at 83ccbe92925da475214b3c14968b3f6d44e9103f.
describe("initial renderer context parity", () => {
  it.each([
    ["plain defaults", "llm", "web_generation_html", false],
    ["overlay with instructions", "llm", "web_generation_html_overlay", true],
    ["activity with instructions", "activity", "activity_generation", true],
  ] as const)("preserves the actual initial LLM call: %s", async (_name, renderType, promptName, populated) => {
    const input: RenderSectionInput = {
      label: "book", pageId: "p1", pageImageBase64: "host", sectionIndex: 0,
      section: { sectionId: "s1", sectionType: "text_only", backgroundColor: "#fff", textColor: "#000", pageNumber: 1, isPruned: false, nodes: [] },
      context: {
        nodes: [{ node_id: "t2", role: "paragraph", text: "Second" }, { node_id: "t1", role: "paragraph", text: "First" }],
        leaf_texts: [{ text_id: "t2", text_type: "paragraph", text: "Second" }, { text_id: "t1", text_type: "paragraph", text: "First" }],
        image_refs: [{ image_id: "img2", image_base64: "second" }, { image_id: "img1", image_base64: "first" }],
        group_ids: ["g2", "g1"],
      },
      userPrompt: populated ? "  Typed instruction.\nAutomatic instruction.  " : " \n ",
      ...(populated ? {
        sourcePages: [{ pageId: "p3", imageBase64: "third" }, { pageId: "p2", imageBase64: "second" }],
        bookFonts: [{ family: "Noto Sans", role: "body", category: "sans-serif", usage_notes: "Body text" }],
        styleguide: "Keep spacing", pageDirection: "rtl" as const,
        typography: { styles: DEFAULT_TYPOGRAPHY.styles.map((style) => ({ ...style, desktopPx: 23 })) },
      } : {}),
    }
    const config: RenderConfig = { renderType, promptName, modelId: "openai:gpt-5.4", maxRetries: 2, timeoutMs: 1000, temperature: 0.2, answerPromptName: "", templateName: "" }
    const stop = new Error("initial call recorded")
    const calls: unknown[] = []
    const model = { generateObject: async (options: Record<string, unknown>) => {
      calls.push({ prompt: options.prompt, context: options.context, log: options.log, maxRetries: options.maxRetries, maxTokens: options.maxTokens, temperature: options.temperature, timeoutMs: options.timeoutMs })
      throw stop
    } } as unknown as LLMModel
    await expect(renderSectionLlm(input, config, model)).rejects.toBe(stop)
    // JSON serialization also preserves the ordered context identity used by callers.
    expect(JSON.stringify(calls)).toMatchSnapshot()
  })
})
