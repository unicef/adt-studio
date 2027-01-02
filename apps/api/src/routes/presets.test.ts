import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { createPresetRoutes } from "./presets.js"
import { DEFAULT_LLM_MODEL_ID } from "@adt/types"

let tmpDir: string
let booksDir: string
let configPath: string
let bundledDir: string
let writableDir: string
let bookStyleguidesDir: string
const previousStyleguidesDir = process.env.STYLEGUIDES_DIR

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-presets-route-"))
  booksDir = path.join(tmpDir, "books")
  configPath = path.join(tmpDir, "resources", "config.yaml")
  bundledDir = path.join(tmpDir, "resources", "assets", "styleguides")
  writableDir = path.join(booksDir, ".styleguides")
  bookStyleguidesDir = path.join(booksDir, "my-book", "styleguides")
  delete process.env.STYLEGUIDES_DIR
  fs.mkdirSync(bundledDir, { recursive: true })
  fs.mkdirSync(writableDir, { recursive: true })
  fs.mkdirSync(bookStyleguidesDir, { recursive: true })
  fs.writeFileSync(
    configPath,
    "# keep this comment\nstructure_types: {}\nrole_types: {}\n",
    "utf-8",
  )
})

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true })
  if (previousStyleguidesDir === undefined) delete process.env.STYLEGUIDES_DIR
  else process.env.STYLEGUIDES_DIR = previousStyleguidesDir
})

function app() {
  return createPresetRoutes(configPath, booksDir)
}

describe("GET /styleguides", () => {
  it("adds book-local guides only when the book is requested", async () => {
    fs.writeFileSync(path.join(bundledDir, "default.md"), "# default")
    fs.writeFileSync(path.join(writableDir, "uploaded.md"), "# uploaded")
    fs.writeFileSync(path.join(bookStyleguidesDir, "my-book-generated.md"), "# generated")

    const globalResponse = await app().request("/styleguides")
    expect(await globalResponse.json()).toEqual({ styleguides: ["default", "uploaded"] })

    const bookResponse = await app().request("/styleguides?book=my-book")
    expect(await bookResponse.json()).toEqual({
      styleguides: ["default", "my-book-generated", "uploaded"],
    })
  })

  it("de-duplicates names across book, uploaded, and bundled sources", async () => {
    for (const dir of [bookStyleguidesDir, writableDir, bundledDir]) {
      fs.writeFileSync(path.join(dir, "default.md"), `# ${dir}`)
    }
    const response = await app().request("/styleguides?book=my-book")
    expect(await response.json()).toEqual({ styleguides: ["default"] })
  })

  it("rejects an invalid book label", async () => {
    const response = await app().request("/styleguides?book=../outside")
    expect(response.status).toBe(400)
  })

  it("lists and previews a generated guide for a dotted book label", async () => {
    const dottedDir = path.join(booksDir, "book.v1", "styleguides")
    fs.mkdirSync(dottedDir, { recursive: true })
    fs.writeFileSync(path.join(dottedDir, "book-v1-generated.md"), "# Generated")

    const listResponse = await app().request("/styleguides?book=book.v1")
    expect(await listResponse.json()).toEqual({ styleguides: ["book-v1-generated"] })

    const previewResponse = await app().request(
      "/styleguides/book-v1-generated/preview?book=book.v1",
    )
    expect(previewResponse.status).toBe(200)
    expect((await previewResponse.json()).html).toContain("Generated")
  })
})

describe("GET /styleguides/:name/preview", () => {
  it("uses markdown from the winning source instead of another source's preview", async () => {
    fs.writeFileSync(path.join(writableDir, "default.md"), "# Writable override")
    fs.writeFileSync(path.join(bundledDir, "default.md"), "# Bundled")
    fs.writeFileSync(path.join(bundledDir, "default-preview.html"), "<p>Bundled preview</p>")

    const response = await app().request("/styleguides/default/preview")
    const body = await response.json()
    expect(body.html).toContain("Writable override")
    expect(body.html).not.toContain("Bundled preview")
  })

  it("serves a book-local generated preview", async () => {
    fs.writeFileSync(path.join(bookStyleguidesDir, "my-book-generated.md"), "# Generated")
    fs.writeFileSync(
      path.join(bookStyleguidesDir, "my-book-generated-preview.html"),
      "<h1>Generated preview</h1>",
    )
    const response = await app().request(
      "/styleguides/my-book-generated/preview?book=my-book",
    )
    expect(await response.json()).toEqual({
      name: "my-book-generated",
      html: "<h1>Generated preview</h1>",
    })
  })

  it("returns 404 for an unknown style guide", async () => {
    const response = await app().request("/styleguides/nope/preview")
    expect(response.status).toBe(404)
  })
})

describe("POST /styleguides/upload", () => {
  it("writes uploads globally and invalidates a stale preview", async () => {
    const stalePreview = path.join(writableDir, "custom-guide-preview.html")
    fs.writeFileSync(stalePreview, "<p>stale</p>")
    const form = new FormData()
    form.append("file", new File(["# uploaded"], "custom-guide.md", { type: "text/markdown" }))

    const response = await app().request("/styleguides/upload", { method: "POST", body: form })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ name: "custom-guide" })
    expect(fs.readFileSync(path.join(writableDir, "custom-guide.md"), "utf-8")).toBe("# uploaded")
    expect(fs.existsSync(stalePreview)).toBe(false)
    expect(fs.existsSync(path.join(bundledDir, "custom-guide.md"))).toBe(false)
  })

  it("returns a clear error when the configured target is invalid", async () => {
    const invalidTarget = path.join(tmpDir, "not-a-directory")
    fs.writeFileSync(invalidTarget, "blocked")
    process.env.STYLEGUIDES_DIR = invalidTarget
    const form = new FormData()
    form.append("file", new File(["# uploaded"], "custom-guide.md"))

    const response = await app().request("/styleguides/upload", { method: "POST", body: form })
    expect(response.status).toBe(500)
    expect(await response.text()).toContain("configured target is not a directory")
  })
})

/** A Save sends the revision the client loaded, as Studio does. */
async function putChoice(routes: ReturnType<typeof app>, url: string, body: object) {
  const { revision } = await (await routes.request("/config/model-choices")).json() as { revision: number }
  return routes.request(url, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, expectedRevision: revision }),
  })
}
const SHIPPED_FILE = "# keep this comment\nstructure_types: {}\nrole_types: {}\n"

describe("global default model", () => {
  it("AC-1: returns the default model when no override is configured", async () => {
    const response = await app().request("/config/default-model")
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ model: DEFAULT_LLM_MODEL_ID, choices: { revision: 0 } })
  })

  it("saves the model as a Settings choice and never writes the shipped file", async () => {
    const routes = app()
    const response = await putChoice(routes, "/config/default-model", { model: " Anthropic:Claude-Sonnet-4-6 " })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      model: "anthropic:Claude-Sonnet-4-6",
      choices: { revision: 1, fields: { default_model: { state: "user", value: "anthropic:Claude-Sonnet-4-6", changedAt: 1 } } },
    })
    expect(fs.readFileSync(configPath, "utf-8")).toBe(SHIPPED_FILE)
    expect(await (await routes.request("/config/default-model")).json()).toMatchObject({
      model: "anthropic:Claude-Sonnet-4-6",
    })
  })

  it("rejects invalid model ids and a write without the loaded revision", async () => {
    expect((await putChoice(app(), "/config/default-model", { model: "../invalid" })).status).toBe(400)
    const unversioned = await app().request("/config/default-model", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai:gpt-5.4" }),
    })
    expect(unversioned.status).toBe(400)
  })
})

describe("the Add Book assistant's model", () => {
  const put = (routes: ReturnType<typeof app>, model: string | null) =>
    putChoice(routes, "/config/setup-assistant-model", { model })

  it("uses the default model until one is set; null is an explicit choice of the default model", async () => {
    const routes = app()
    expect(await (await routes.request("/config/setup-assistant-model")).json()).toMatchObject({ model: null, defaultModel: DEFAULT_LLM_MODEL_ID })
    expect((await put(routes, "anthropic:claude-sonnet-4-6")).status).toBe(200)
    expect(await (await routes.request("/config/setup-assistant-model")).json()).toMatchObject({ model: "anthropic:claude-sonnet-4-6", defaultModel: DEFAULT_LLM_MODEL_ID })
    expect((await put(routes, null)).status).toBe(200)
    expect(await (await routes.request("/config/setup-assistant-model")).json()).toMatchObject({
      model: null,
      choices: { revision: 2, fields: { setup_assistant_model: { state: "user", value: null } } },
    })
    expect(fs.readFileSync(configPath, "utf-8")).toBe(SHIPPED_FILE)
  })

  it("rejects invalid model ids", async () => {
    expect((await put(app(), "../invalid")).status).toBe(400)
  })
})

describe("global specialized model defaults", () => {
  it("persists the Nano Banana 2 default across route instances", async () => {
    const defaults = { imageGeneration: "google:gemini-3.1-flash-image", speechGeneration: "tts-1-hd" }
    const saved = await putChoice(app(), "/config/specialized-model-defaults", defaults)
    expect(saved.status).toBe(200)
    expect(await (await app().request("/config/specialized-model-defaults")).json()).toMatchObject(defaults)
    expect(fs.readFileSync(configPath, "utf-8")).toBe(SHIPPED_FILE)
  })

  it("returns built-in defaults when no overrides are configured", async () => {
    const response = await app().request("/config/specialized-model-defaults")
    expect(await response.json()).toMatchObject({
      imageGeneration: "openai:gpt-image-2.6-flare",
      speechGeneration: "gpt-4o-mini-tts",
    })
  })

  it("records only the fields sent, normalized", async () => {
    const response = await putChoice(app(), "/config/specialized-model-defaults", { imageGeneration: " OpenAI:DALL-E-3 " })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      imageGeneration: "openai:DALL-E-3",
      speechGeneration: "gpt-4o-mini-tts",
      choices: { fields: { default_image_generation_model: { state: "user" }, default_speech_generation_model: { state: "absent" } } },
    })
    const both = await putChoice(app(), "/config/specialized-model-defaults", { imageGeneration: "openai:DALL-E-3", speechGeneration: " TTS-1-HD " })
    expect(await both.json()).toMatchObject({ imageGeneration: "openai:DALL-E-3", speechGeneration: "tts-1-hd" })
    expect(fs.readFileSync(configPath, "utf-8")).toBe(SHIPPED_FILE)
  })

  it("rejects invalid specialized model ids and an empty write", async () => {
    expect((await putChoice(app(), "/config/specialized-model-defaults", { imageGeneration: "gpt-image-2", speechGeneration: "../invalid" })).status).toBe(400)
    expect((await putChoice(app(), "/config/specialized-model-defaults", {})).status).toBe(400)
  })
})

describe("global task models", () => {
  function writeConfig(content: string) {
    fs.writeFileSync(configPath, content, "utf-8")
  }

  // A Settings Save sends the revision it loaded (SPEC-0011 S, G2).
  const put = (body: object) => putChoice(app(), "/config/task-models", body)

  it("drops shipped pins under a non-OpenAI default but returns them as written for a book's table", async () => {
    writeConfig([
      "structure_types: {}",
      "role_types: {}",
      "default_model: \"anthropic:claude-sonnet-4-5\"",
      "page_sectioning:",
      "  prompt: page_sectioning",
      "  model: \"openai:gpt-6.1-sol\"",
      "  reasoning_effort: medium",
      "",
    ].join("\n"))

    type Task = { id: string; model: string | null; reasoningEffort: string | null }
    const body = await (await app().request("/config/task-models")).json() as {
      tasks: Task[]
      configuredTasks: Task[]
    }
    expect(body.tasks.find((task) => task.id === "page_sectioning")).toMatchObject({ model: null, reasoningEffort: null })
    expect(body.configuredTasks.find((task) => task.id === "page_sectioning")).toMatchObject({
      model: "openai:gpt-6.1-sol",
      reasoningEffort: "medium",
    })
  })

  it("lists step tasks and LLM render strategies with their prompts", async () => {
    writeConfig([
      "# keep this comment",
      "structure_types: {}",
      "role_types: {}",
      "page_sectioning:",
      "  prompt: page_sectioning",
      "  model: \"openai:gpt-5.4\"",
      "render_strategies:",
      "  llm:",
      "    render_type: llm",
      "    config:",
      "      prompt: web_generation_html",
      "      visual_refinement:",
      "        enabled: true",
      "  one_column:",
      "    render_type: template",
      "",
    ].join("\n"))

    const body = await (await app().request("/config/task-models")).json() as {
      defaultModel: string
      tasks: Array<{ id: string; prompts: string[]; model: string | null }>
    }
    expect(body.defaultModel).toBe(DEFAULT_LLM_MODEL_ID)
    expect(body.tasks.find((task) => task.id === "page_sectioning")).toMatchObject({
      model: "openai:gpt-5.4",
      prompts: ["page_sectioning", "page_sectioning_refinement", "html_edit", "html_edit_verify"],
    })
    expect(body.tasks.find((task) => task.id === "render_strategies.llm")).toMatchObject({
      kind: "render-strategy",
      model: null,
      prompts: ["web_generation_html"],
    })
    expect(body.tasks.some((task) => task.id === "render_strategies.one_column")).toBe(false)
    expect(body.tasks.find((task) => task.id === "visual_review")).toMatchObject({
      model: null,
      prompts: ["visual_review"],
    })
  })

  it("sets and clears a task model as a Settings choice and never writes the shipped file", async () => {
    const saved = await put({ id: "metadata", model: " OpenAI:GPT-5.4 " })
    expect(saved.status).toBe(200)
    const savedBody = await saved.json() as { tasks: Array<{ id: string; model: string | null }> }
    expect(savedBody.tasks.find((task) => task.id === "metadata")?.model).toBe("openai:GPT-5.4")
    expect(savedBody).toMatchObject({ choices: { tasks: { metadata: { model: { state: "user", value: "openai:GPT-5.4" } } } } })
    expect(fs.readFileSync(configPath, "utf-8")).toBe(SHIPPED_FILE)

    // Clearing is an explicit choice of "no own model", not a deletion.
    const cleared = await put({ id: "metadata", model: null })
    expect(cleared.status).toBe(200)
    const clearedBody = await cleared.json() as { tasks: Array<{ id: string; model: string | null }> }
    expect(clearedBody.tasks.find((task) => task.id === "metadata")?.model).toBeNull()
    expect(clearedBody).toMatchObject({ choices: { tasks: { metadata: { model: { state: "user", value: null } } } } })
    expect(fs.readFileSync(configPath, "utf-8")).toBe(SHIPPED_FILE)
  })

  it("sets and clears a task reasoning effort supported by its model", async () => {
    const saved = await put({ id: "metadata", reasoningEffort: "xhigh" })
    expect(saved.status).toBe(200)
    const body = await saved.json() as { tasks: Array<{ id: string; reasoningEffort: string | null }> }
    expect(body.tasks.find((task) => task.id === "metadata")?.reasoningEffort).toBe("xhigh")
    expect(fs.readFileSync(configPath, "utf-8")).toBe(SHIPPED_FILE)

    const cleared = await put({ id: "metadata", reasoningEffort: null })
    expect(cleared.status).toBe(200)
    expect(await cleared.json()).toMatchObject({ choices: { tasks: { metadata: { reasoning_effort: { state: "user", value: null } } } } })
    expect(fs.readFileSync(configPath, "utf-8")).toBe(SHIPPED_FILE)
  })

  it("rejects an effort the effective model does not support", async () => {
    const response = await put({ id: "metadata", model: "openai:gpt-5.4", reasoningEffort: "max" })
    expect(response.status).toBe(400)
    expect(await response.text()).toContain("does not support reasoning effort")
    expect((await put({ id: "metadata", model: "openai:gpt-4.1", reasoningEffort: "low" })).status).toBe(400)
    expect(fs.readFileSync(configPath, "utf-8")).toBe("# keep this comment\nstructure_types: {}\nrole_types: {}\n")
  })

  it("keeps a saved effort when the task's model has no effort setting", async () => {
    const config = [
      "structure_types: {}",
      "role_types: {}",
      "default_model: \"anthropic:claude-sonnet-4-5\"",
      "metadata:",
      "  reasoning_effort: \"low\"",
      "",
    ].join("\n")
    writeConfig(config)

    // The model changes and the effort is left alone: the pipeline ignores it on Claude.
    const moved = await put({ id: "metadata", model: "anthropic:claude-opus-4" })
    expect(moved.status).toBe(200)
    const body = await moved.json() as { tasks: Array<{ id: string; model: string | null; reasoningEffort: string | null }> }
    expect(body.tasks.find((task) => task.id === "metadata")).toMatchObject({
      model: "anthropic:claude-opus-4",
      reasoningEffort: "low",
    })
    expect(fs.readFileSync(configPath, "utf-8")).toContain("reasoning_effort: \"low\"")

    // An effort the request sets on that model is still refused.
    expect((await put({ id: "metadata", reasoningEffort: "high" })).status).toBe(400)
  })

  it("rejects a model that does not offer the task's saved effort level", async () => {
    const config = "structure_types: {}\nrole_types: {}\nmetadata:\n  reasoning_effort: \"max\"\n"
    writeConfig(config)

    const response = await put({ id: "metadata", model: "openai:gpt-5.4" })
    expect(response.status).toBe(400)
    expect(await response.text()).toContain("does not support reasoning effort")
    expect(fs.readFileSync(configPath, "utf-8")).toBe(config)
  })

  it("sets the default reasoning effort as a choice; null and \"none\" stay distinct", async () => {
    const request = (reasoningEffort: string | null) => putChoice(app(), "/config/default-reasoning-effort", { reasoningEffort })
    const saved = await request("medium")
    expect(saved.status).toBe(200)
    expect((await saved.json() as { defaultReasoningEffort: string | null }).defaultReasoningEffort).toBe("medium")
    const none = await request("none")
    expect(await none.json()).toMatchObject({ defaultReasoningEffort: "none", choices: { fields: { default_reasoning_effort: { state: "user", value: "none" } } } })
    const cleared = await request(null)
    expect(await cleared.json()).toMatchObject({ defaultReasoningEffort: null, choices: { fields: { default_reasoning_effort: { state: "user", value: null } } } })
    expect(fs.readFileSync(configPath, "utf-8")).toBe("# keep this comment\nstructure_types: {}\nrole_types: {}\n")
    expect((await request("extreme")).status).toBe(400)
  })

  it("rejects unknown tasks, invalid models and a write without the loaded revision", async () => {
    expect((await put({ id: "nope", model: "openai:gpt-5.4" })).status).toBe(404)
    expect((await put({ id: "metadata", model: "../invalid" })).status).toBe(400)
    const unrevised = await app().request("/config/task-models", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: "metadata", model: "openai:gpt-5.4" }),
    })
    expect(unrevised.status).toBe(400)
    expect(fs.readFileSync(configPath, "utf-8")).toBe(SHIPPED_FILE)
  })
})
