import { describe, expect, it, vi } from "vitest"
import type { GenerateObjectOptions, GenerateObjectResult, LLMModel } from "@adt/llm"
import {
  collectOptionalTextIds,
  minimumLearnerResponseCount,
  renderSectionLlm,
} from "../render-llm.js"
import type { RenderConfig, RenderNode, RenderSectionInput } from "../web-rendering.js"

describe("collectOptionalTextIds", () => {
  it("marks single-underscore blank-cell leaves as optional (crossword cells)", () => {
    const optional = collectOptionalTextIds([
      { text_id: "n1", text_type: "activity_fill_in_the_blank", text: "_" },
      { text_id: "n2", text_type: "activity_fill_in_the_blank", text: "__" },
      { text_id: "n3", text_type: "activity_fill_in_the_blank", text: "___" },
    ])
    expect(optional.has("n1")).toBe(true)
    expect(optional.has("n2")).toBe(true)
    expect(optional.has("n3")).toBe(true)
  })

  it("marks visible letters as required (not optional)", () => {
    const optional = collectOptionalTextIds([
      { text_id: "n1", text_type: "activity_fill_in_the_blank", text: "R" },
      { text_id: "n2", text_type: "activity_fill_in_the_blank", text: "E" },
    ])
    expect(optional.has("n1")).toBe(false)
    expect(optional.has("n2")).toBe(false)
  })

  it("marks enumeration-marker label leaves as optional, but not real labels", () => {
    const optional = collectOptionalTextIds([
      { text_id: "m1", text_type: "label", text: "1." },
      { text_id: "m2", text_type: "label", text: "10." },
      { text_id: "m3", text_type: "label", text: "(i)" },
      { text_id: "m4", text_type: "label", text: "(vii)" },
      { text_id: "m5", text_type: "label", text: "(a)" },
      // Real content labels and non-label roles stay required.
      { text_id: "r1", text_type: "label", text: "Sehemu A" },
      { text_id: "r2", text_type: "text", text: "1." },
    ])
    expect(optional.has("m1")).toBe(true)
    expect(optional.has("m2")).toBe(true)
    expect(optional.has("m3")).toBe(true)
    expect(optional.has("m4")).toBe(true)
    expect(optional.has("m5")).toBe(true)
    expect(optional.has("r1")).toBe(false)
    expect(optional.has("r2")).toBe(false)
  })

  it("marks footer/header/page_number roles as optional", () => {
    const optional = collectOptionalTextIds([
      { text_id: "f1", text_type: "footer", text: "Some footer text" },
      { text_id: "h1", text_type: "header", text: "Header" },
      { text_id: "p1", text_type: "page_number", text: "42" },
    ])
    expect(optional.has("f1")).toBe(true)
    expect(optional.has("h1")).toBe(true)
    expect(optional.has("p1")).toBe(true)
  })

  it("marks placeholder-only text with underscores and separators as optional", () => {
    const optional = collectOptionalTextIds([
      { text_id: "n1", text_type: "activity_fill_in_the_blank", text: "_ _ _" },
      { text_id: "n2", text_type: "activity_fill_in_the_blank", text: "___/___/___" },
      { text_id: "n3", text_type: "activity_fill_in_the_blank", text: "..." },
    ])
    expect(optional.has("n1")).toBe(true)
    expect(optional.has("n2")).toBe(true)
    expect(optional.has("n3")).toBe(true)
  })

  it("does not mark mixed text-with-blank leaves as optional", () => {
    const optional = collectOptionalTextIds([
      { text_id: "n1", text_type: "activity_fill_in_the_blank", text: "Nombre: ___" },
      { text_id: "n2", text_type: "activity_fill_in_the_blank", text: "El Sol es una ___" },
    ])
    expect(optional.has("n1")).toBe(false)
    expect(optional.has("n2")).toBe(false)
  })

  it("does not match a single dot (normal punctuation)", () => {
    const optional = collectOptionalTextIds([
      { text_id: "n1", text_type: "text", text: "." },
    ])
    expect(optional.has("n1")).toBe(false)
  })

  it("matches a stateful regex consistently across repeated calls", () => {
    const leaves = [
      { text_id: "n1", text_type: "activity_fill_in_the_blank", text: "_" },
    ]
    expect(collectOptionalTextIds(leaves).has("n1")).toBe(true)
    expect(collectOptionalTextIds(leaves).has("n1")).toBe(true)
    expect(collectOptionalTextIds(leaves).has("n1")).toBe(true)
  })
})

describe("minimumLearnerResponseCount", () => {
  it("does not require controls for rhetorical prose, captions or framing questions", () => {
    expect(minimumLearnerResponseCount([
      { node_id: "intro", role: "text", text: "But where does this information come from?" },
      { node_id: "answer", role: "text", text: "Meteorologists collect data about weather." },
      { node_id: "caption", role: "caption", text: "What makes turbines spin? The wind pushes their blades." },
      { node_id: "sidebar", structure: "sidebar", children: [
        { node_id: "heading", role: "subheading", text: "Big Question" },
        { node_id: "question", role: "text", text: "What do meteorologists do?" },
      ] },
    ])).toBe(0)
  })

  it("counts the explicit exercise but not nearby rhetorical questions on a mixed page", () => {
    expect(minimumLearnerResponseCount([
      { node_id: "rhetorical", role: "text", text: "Why does it rain? Water condenses in clouds." },
      { node_id: "exercise", structure: "activity", children: [
        { node_id: "instruction", role: "activity_instruction", text: "Explain your answer to a partner." },
        { node_id: "question", role: "activity_question", text: "How does the diagram show condensation?" },
      ] },
    ])).toBe(1)
  })

  it("does not double-count a question and its response blank", () => {
    expect(minimumLearnerResponseCount([
      {
        node_id: "activity",
        structure: "activity",
        children: [
          { node_id: "q1", role: "activity_question", text: "Name the animal." },
          { node_id: "b1", role: "activity_fill_in_the_blank", text: "___" },
        ],
      },
    ])).toBe(1)
  })

  it("counts extra writing lines under one answer once, so they can share a textarea", () => {
    expect(minimumLearnerResponseCount([
      { node_id: "a", structure: "activity", children: [
        { node_id: "q1", role: "activity_question", text: "Write about life in the village." },
        { node_id: "l1", role: "activity_fill_in_the_blank", text: "___" },
        { node_id: "l2", role: "activity_fill_in_the_blank", text: "___" },
        { node_id: "l3", role: "activity_fill_in_the_blank", text: "___" },
        { node_id: "i2", role: "activity_instruction", text: "Continue the sentence." },
        { node_id: "s1", role: "activity_fill_in_the_blank", text: "Many people prefer the village because ___" },
        { node_id: "s2", role: "activity_fill_in_the_blank", text: "___" },
      ] },
    ])).toBe(2)
  })

  it("still counts per-letter cells and separately labelled fields one by one", () => {
    expect(minimumLearnerResponseCount([
      { node_id: "grid", structure: "activity", children: [
        { node_id: "c1", role: "activity_fill_in_the_blank", text: "_" },
        { node_id: "c2", role: "activity_fill_in_the_blank", text: "_" },
        { node_id: "c3", role: "activity_fill_in_the_blank", text: "_" },
      ] },
      { node_id: "venn", structure: "image_group", children: [
        { node_id: "label1", role: "label", text: "Another village" },
        { node_id: "f1", role: "activity_fill_in_the_blank", text: "___" },
        { node_id: "label2", role: "label", text: "In common" },
        { node_id: "f2", role: "activity_fill_in_the_blank", text: "___" },
      ] },
    ])).toBe(5)
  })

  it("requires one response per question even when the questions share one writing area", () => {
    expect(minimumLearnerResponseCount([
      { node_id: "a", structure: "activity", children: [
        { node_id: "q1", role: "activity_question", text: "What are children's rights?" },
        { node_id: "q2", role: "activity_question", text: "What is the fairest way?" },
        { node_id: "q3", role: "activity_question", text: "How do you understand the saying?" },
        { node_id: "shared", role: "activity_fill_in_the_blank", text: "___" },
      ] },
    ])).toBe(3)
  })

  it("counts the true and false cells of one true/false row as one statement", () => {
    const row = (n: number): RenderNode => ({ node_id: `r${n}`, structure: "table_row", children: [
      { node_id: `r${n}t`, structure: "table_cell", children: [{ node_id: `r${n}s`, role: "text", text: `Statement ${n}` }] },
      { node_id: `r${n}v`, structure: "table_cell", children: [{ node_id: `r${n}vb`, role: "activity_fill_in_the_blank", text: "___" }] },
      { node_id: `r${n}g`, structure: "table_cell", children: [{ node_id: `r${n}gb`, role: "activity_fill_in_the_blank", text: "___" }] },
    ] })
    const table: RenderNode[] = [{ node_id: "t", structure: "table", children: [row(1), row(2), row(3)] }]
    expect(minimumLearnerResponseCount(table, "activity_true_false")).toBe(3)
    expect(minimumLearnerResponseCount(table, "activity_fill_in_a_table")).toBe(6)
  })

  it("counts only the empty cells of a letter-cell word, not the given letters", () => {
    const cells = ["A", "_", "A", "R", "_", "-", "_", "A"].map((text, i): RenderNode => ({ node_id: `c${i}`, role: "activity_fill_in_the_blank", text }))
    expect(minimumLearnerResponseCount([{ node_id: "a", structure: "activity", children: cells }], "activity_fill_in_the_blank")).toBe(3)
  })

  it("still counts word prompts that sit apart from the section's placeholder blanks", () => {
    // "Make one sentence per word" items, each in its own list item, next to a
    // separate exercise whose blanks show `___`: every word needs an answer.
    const item = (id: string, text: string): RenderNode => ({ node_id: id, structure: "list_item", children: [{ node_id: `${id}t`, role: "activity_fill_in_the_blank", text }] })
    const nodes: RenderNode[] = [{ node_id: "a", structure: "activity", children: [
      { node_id: "l1", structure: "list", children: [item("w1", "1. bingwa"), item("w2", "2. heshimu"), item("w3", "3. azimia")] },
      { node_id: "l2", structure: "list", children: [item("p1", "1. ___ kwamba ___"), item("p2", "2. ___ kuwa ___")] },
    ] }]
    expect(minimumLearnerResponseCount(nodes, "activity_fill_in_the_blank")).toBe(5)
  })

  it("treats a passage split into consecutive question sentences as one choice question", () => {
    const option = (id: string): RenderNode => ({ node_id: id, structure: "activity_option", children: [{ node_id: `${id}t`, role: "text", text: id }] })
    const nodes: RenderNode[] = [{ node_id: "a", structure: "activity", children: [
      { node_id: "q1", role: "activity_question", text: "Episode one." }, option("o1"), option("o2"),
      { node_id: "q2a", role: "activity_question", text: "The grandfather challenged her." },
      { node_id: "q2b", role: "activity_question", text: "Elena accepted." },
      { node_id: "q2c", role: "activity_question", text: "Sometimes she lost." }, option("o3"), option("o4"),
    ] }]
    expect(minimumLearnerResponseCount(nodes, "activity_multiple_choice")).toBe(2)
    // Open-ended questions listed together are still separate answers.
    expect(minimumLearnerResponseCount(nodes, "activity_open_ended_answer")).toBe(4)
  })

  it("requires one response for non-English activity instructions", () => {
    expect(minimumLearnerResponseCount([
      { node_id: "i1", role: "activity_instruction", text: "Completa las frases." },
      { node_id: "i2", role: "activity_instruction", text: "Usa el banco de palabras." },
    ])).toBe(1)
  })

  it("uses the larger of question and blank counts", () => {
    expect(minimumLearnerResponseCount([
      { node_id: "q1", role: "activity_question", text: "First?" },
      { node_id: "q2", role: "activity_question", text: "Second?" },
      { node_id: "b1", role: "activity_fill_in_the_blank", text: "___" },
    ])).toBe(2)
  })
})

describe("renderSectionLlm visual review routing", () => {
  const RENDERED_HTML =
    '<section role="region" data-section-type="text_only" data-section-id="s1"><p data-id="t1">Hello</p></section>'

  /** Records which prompt the review loop rendered and with what context. */
  function makeReviewModel(): {
    model: LLMModel
    calls: Array<{ promptName: string; context: Record<string, unknown> }>
  } {
    const calls: Array<{ promptName: string; context: Record<string, unknown> }> = []
    const model: LLMModel = {
      renderPrompt: async (promptName, context) => {
        calls.push({ promptName, context })
        return [{ role: "system", content: "You are a reviewer." }]
      },
      // Approve immediately — this test is about prompt selection, not revisions.
      generateObject: async <T>() =>
        ({
          object: { approved: true, reasoning: "looks good", content: "" } as T,
        }) as GenerateObjectResult<T>,
    }
    return { model, calls }
  }

  const renderModel: LLMModel = {
    renderPrompt: async () => [{ role: "system", content: "You are a renderer." }],
    generateObject: async <T>() =>
      ({
        object: { reasoning: "rendered", content: RENDERED_HTML } as T,
      }) as GenerateObjectResult<T>,
  }

  function makeInput(userPrompt?: string): RenderSectionInput {
    return {
      label: "book",
      pageId: "pg001",
      pageImageBase64: "cGFnZQ==",
      sectionIndex: 0,
      section: {
        sectionId: "s1",
        sectionType: "text_only",
        backgroundColor: "#fff",
        textColor: "#000",
        pageNumber: 1,
        isPruned: false,
        nodes: [],
      },
      context: {
        nodes: [{ node_id: "t1", role: "paragraph", text: "Hello" }],
        leaf_texts: [{ text_id: "t1", text_type: "paragraph", text: "Hello" }],
        image_refs: [],
        group_ids: [],
      },
      ...(userPrompt !== undefined && { userPrompt }),
    }
  }

  const config: RenderConfig = {
    renderType: "llm",
    promptName: "web_generation_html",
    modelId: "openai:gpt-5.4",
    maxRetries: 1,
    timeoutMs: 1000,
    temperature: 0.2,
    answerPromptName: "",
    templateName: "",
    visualRefinement: {
      enabled: true,
      promptName: "visual_review",
      maxIterations: 1,
      timeoutMs: 1000,
      temperature: 0.2,
    },
  }

  function makeDeps(reviewModel: LLMModel) {
    return {
      screenshotRenderer: {
        screenshot: async () => "aGVsbG8=",
        close: async () => {},
      },
      webAssetsDir: "/tmp/nonexistent",
      llmModel: reviewModel,
    }
  }

  it("uses the flexible reviewer and forwards instructions on a user-directed re-render", async () => {
    const { model, calls } = makeReviewModel()
    await renderSectionLlm(
      makeInput("Use a yellow background and red text."),
      config,
      renderModel,
      makeDeps(model),
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].promptName).toBe("visual_review_flexible")
    expect(calls[0].context.user_instructions).toBe("Use a yellow background and red text.")
  })

  it("preserves a custom reviewer when instructions are provided", async () => {
    const { model, calls } = makeReviewModel()
    const customConfig: RenderConfig = {
      ...config,
      visualRefinement: {
        ...config.visualRefinement!,
        promptName: "custom_visual_review",
      },
    }

    await renderSectionLlm(
      makeInput("Use a yellow background and red text."),
      customConfig,
      renderModel,
      makeDeps(model),
    )

    expect(calls).toHaveLength(1)
    expect(calls[0].promptName).toBe("custom_visual_review")
    expect(calls[0].context.user_instructions).toBe("Use a yellow background and red text.")
  })

  it("keeps the configured reviewer when there is no user prompt", async () => {
    const { model, calls } = makeReviewModel()
    await renderSectionLlm(makeInput(), config, renderModel, makeDeps(model))

    expect(calls).toHaveLength(1)
    expect(calls[0].promptName).toBe("visual_review")
    expect(calls[0].context.user_instructions).toBe("")
  })

  it("treats a whitespace-only prompt as no instructions", async () => {
    const { model, calls } = makeReviewModel()
    await renderSectionLlm(makeInput("   \n  "), config, renderModel, makeDeps(model))

    expect(calls).toHaveLength(1)
    expect(calls[0].promptName).toBe("visual_review")
    expect(calls[0].context.user_instructions).toBe("")
  })

  it("dispatches actual initial, review and answer calls by stable role even when prompt names coincide", async () => {
    const roles: Array<{ pageId: string; sectionId: string; role: "initial" | "answer" | "review" }> = []
    const { model: review, calls } = makeReviewModel()
    const answerCalls: GenerateObjectOptions[] = []
    const answer: LLMModel = { renderPrompt: async () => [], generateObject: async <T>(options: GenerateObjectOptions) => {
      answerCalls.push(options)
      return { object: { reasoning: "answers", answers: [{ id: "one", value: "answer" }] } as T }
    } }
    const fallback: LLMModel = { renderPrompt: async () => [], generateObject: async () => { throw new Error("must use the scoped model") } }
    const models = { initial: renderModel, review, answer }
    const result = await renderSectionLlm(makeInput("Use yellow"), { ...config, renderType: "activity", promptName: "shared", answerPromptName: "shared",
      visualRefinement: { ...config.visualRefinement!, promptName: "shared" } }, fallback, makeDeps(fallback), {
      phaseModel(scope, old) {
        expect(old).toBe(fallback)
        roles.push(scope)
        return models[scope.role]
      },
    })
    expect(roles).toEqual(["initial", "review", "answer"].map(role => ({ pageId: "pg001", sectionId: "s1", role })))
    expect(calls.map(call => call.promptName)).toEqual(["shared"])
    expect(answerCalls[0]).toMatchObject({ prompt: "shared", context: { activity_html: expect.stringContaining("Hello") } })
    expect(result.activityAnswers).toBeDefined()
  })

  it("propagates scoped dispatch refusal without starting the fallback model", async () => {
    const reason = { refused: "actual renderer scope" }, generateObject = vi.fn()
    const fallback: LLMModel = { renderPrompt: async () => [], generateObject: async <T>(): Promise<GenerateObjectResult<T>> => { generateObject(); throw new Error("fallback must remain unused") } }
    await expect(renderSectionLlm(makeInput(), config, fallback, undefined,
      { phaseModel() { throw reason } })).rejects.toBe(reason)
    expect(generateObject).not.toHaveBeenCalled()
  })

  it("does not dispatch review when its actual dependency path is absent", async () => {
    const roles: string[] = []
    await renderSectionLlm(makeInput(), config, renderModel, undefined, { phaseModel(scope, fallback) { roles.push(scope.role); return fallback } })
    expect(roles).toEqual(["initial"])
  })

  it("derives ordering answers without selecting an answer phase model", async () => {
    const roles: string[] = [], input = makeInput()
    input.section = { ...input.section, sectionType: "activity_ordering" }
    const html = '<section data-section-id="s1" data-section-type="activity_ordering" data-correct-order="second,first"><ol data-activity-order-list><li data-activity-item="first">One</li><li data-activity-item="second">Two</li></ol></section>'
    const initial: LLMModel = { renderPrompt: async () => [], generateObject: async <T>() => ({ object: { reasoning: "ordering", content: html } as T }) }
    const result = await renderSectionLlm(input, { ...config, renderType: "activity", answerPromptName: "must_not_run", visualRefinement: undefined }, initial, undefined,
      { phaseModel(scope, fallback) { roles.push(scope.role); return fallback } })
    expect(roles).toEqual(["initial"])
    expect(Object.values(result.activityAnswers!).sort()).toEqual(["1", "2"])
  })
})

// SPEC-0024: the page the render call returns goes into the messages of the
// calls that follow it, and the cache key hashes those messages. So what the
// rewrite does to a page decides whether those calls run again.
describe("renderSectionLlm direction-neutral rewrite and the calls that read the page", () => {
  const WRITTEN_HTML =
    '<div id="content" class="container"><section role="region" data-section-type="text_only" data-section-id="s1">' +
    '<p class="text-left" data-id="t1">Hello</p></section></div>'

  // Applies the validate hook the way the client does: the caller gets the
  // validator's cleaned result, not what the model wrote.
  const renderModel: LLMModel = {
    renderPrompt: async () => [{ role: "system", content: "You are a renderer." }],
    generateObject: async <T>(opts: GenerateObjectOptions) => {
      const written = { reasoning: "rendered", content: WRITTEN_HTML }
      const checked = opts.validate?.(written, opts.context ?? {})
      expect(checked?.errors ?? []).toEqual([])
      return { object: (checked?.cleaned ?? written) as T } as GenerateObjectResult<T>
    },
  }

  /** Everything the review call is sent, as one string, and the stored page. */
  async function reviewed(pageDirection: "rtl" | "ltr" | undefined): Promise<{ sent: string; stored: string }> {
    const sent: unknown[] = []
    const reviewModel: LLMModel = {
      renderPrompt: async (_promptName, context) => {
        sent.push(context.current_html)
        return [{ role: "system", content: "You are a reviewer." }]
      },
      generateObject: async <T>(opts: GenerateObjectOptions) => {
        sent.push(opts.messages)
        return {
          object: { approved: true, reasoning: "looks good", content: "" } as T,
        } as GenerateObjectResult<T>
      },
    }
    const rendering = await renderSectionLlm(
      {
        label: "book",
        pageId: "pg001",
        pageImageBase64: "cGFnZQ==",
        sectionIndex: 0,
        section: {
          sectionId: "s1",
          sectionType: "text_only",
          backgroundColor: "#fff",
          textColor: "#000",
          pageNumber: 1,
          isPruned: false,
          nodes: [],
        },
        context: {
          nodes: [{ node_id: "t1", role: "paragraph", text: "Hello" }],
          leaf_texts: [{ text_id: "t1", text_type: "paragraph", text: "Hello" }],
          image_refs: [],
          group_ids: [],
        },
        pageDirection,
      },
      {
        renderType: "llm",
        promptName: "web_generation_html",
        modelId: "openai:gpt-5.4",
        maxRetries: 1,
        timeoutMs: 1000,
        temperature: 0.2,
        answerPromptName: "",
        templateName: "",
        visualRefinement: { enabled: true, promptName: "visual_review", maxIterations: 1, timeoutMs: 1000, temperature: 0.2 },
      },
      renderModel,
      {
        screenshotRenderer: { screenshot: async () => "aGVsbG8=", close: async () => {} },
        webAssetsDir: "/tmp/nonexistent",
        llmModel: reviewModel,
      },
    )
    return { sent: JSON.stringify(sent), stored: rendering.html }
  }

  it("AC-20: sends the review the same page whether or not a left-to-right book has a right-to-left translation", async () => {
    const alone = await reviewed(undefined)
    const withTranslation = await reviewed("ltr")
    expect(alone.sent).toContain("text-left")
    expect(withTranslation.sent).toBe(alone.sent)
    expect(withTranslation.stored).toBe(alone.stored)
  })

  it("AC-20: sends the review the rewritten page for a right-to-left book, which is what is stored", async () => {
    const { sent, stored } = await reviewed("rtl")
    expect(sent).toContain("text-end")
    expect(sent).not.toContain("text-left")
    expect(stored).toContain('class="text-end" data-id="t1"')
  })
})
