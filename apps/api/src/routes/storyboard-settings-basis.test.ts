import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { beforeEach, afterEach, expect, it } from "vitest"
import { createBookStorage, withBookWriter, writeSectioningLifecycle } from "@adt/storage"
import { loadBookConfig } from "@adt/pipeline"
import type { StoryboardSettingsConfirmation, StoryboardSettingsDraft } from "@adt/types"
import { readStoryboardSettingsInputs, readStoryboardSettingsPreview } from "../../../../packages/pipeline/src/storyboard-settings.js"
import { prepareStoryboardSettingsContextPreview, prepareStoryboardSettingsContextTransition, validateStoryboardSettingsContextTransition, finishStoryboardSettingsContextTransition } from "../../../../packages/pipeline/src/storyboard-settings-context.js"
import { writeBookPromptOverride } from "./prompts.js"
let root: string, prompts: string, configPath: string, storage: ReturnType<typeof createBookStorage>
const label = "book"
const sources = () => ({ promptsDir: prompts, templatesDir: path.join(root, "templates"), resolveStyleguide: () => undefined })
const target = () => loadBookConfig(label, root, configPath)
const draft = (content = '{% chat role: "system" %}Changed{% endchat %}'): StoryboardSettingsDraft => ({ config: {}, prompts: [{ name: "web_generation_html", modelId: null, content }], templates: [] })
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "settings-basis-")); prompts = path.join(root, "prompts"); fs.mkdirSync(prompts); fs.mkdirSync(path.join(root, "templates"))
  configPath = path.join(root, "config.yaml"); fs.writeFileSync(configPath, "default_model: ollama:fixture\nstructure_types: {}\nrole_types: {}\n")
  fs.writeFileSync(path.join(prompts, "web_generation_html.liquid"), '{% chat role: "system" %}Original{% endchat %}')
  fs.writeFileSync(path.join(prompts, "detail.liquid"), "Held dependency")
  storage = createBookStorage(label, root)
  storage.putExtractedPage({ pageId: "p1", pageNumber: 1, text: "Words", positionedText: { drawItems: [], pageWidth: 10, pageHeight: 20, renderWidth: 10, renderHeight: 20 }, images: [], pageImage: { pageId: "p1", imageId: "p1_page", buffer: Buffer.from("pixels"), hash: "fixture", width: 10, height: 20, format: "png" } })
  storage.putNodeData("page-sectioning", "p1", { reasoning: "source", sections: [{ sectionId: "p1_sec001", sectionType: "text_only", pageNumber: 1, isPruned: false, backgroundColor: "white", textColor: "black", nodes: [{ nodeId: "p1_text", role: "text", text: "Words", isPruned: false }] }] })
  storage.putNodeData("web-rendering", "p1", { source: "manual", sections: [{ sectionId: "p1_sec001", sectionIndex: 0, sectionType: "text_only", reasoning: "old", html: "Retained" }] })
  writeSectioningLifecycle(path.join(root, label), "page", true)
})
afterEach(() => { storage.close(); fs.rmSync(root, { recursive: true, force: true }) })
async function selected(input: StoryboardSettingsDraft) {
  const preview = await prepareStoryboardSettingsContextPreview(storage, label, root, configPath, sources(), target(), input)
  const confirmation: StoryboardSettingsConfirmation = { kind: "stage", beforeInputReceipt: preview.beforeInputReceipt, configurationReceipt: preview.protection.configurationReceipt, draftReceipt: preview.draftReceipt, prospectiveEffectiveInputsDigest: preview.prospectiveEffectiveInputsDigest, pages: preview.protection.pages,
    replacement: { action: "stage", inputReceipt: preview.protection.inputReceipt, pages: preview.protection.pages, sectionIds: [] } }
  const final = await prepareStoryboardSettingsContextPreview(storage, label, root, configPath, sources(), target(), input, undefined, confirmation)
  confirmation.replacement!.contextClosures = final.protection.contextClosures
  return confirmation
}
it("readonly prospective input creation does not create overrides and rejects conflicting duplicate destinations", () => {
  const before = fs.readdirSync(path.join(root, label)).sort()
  const inputs = readStoryboardSettingsInputs(storage, path.join(root, label), sources(), target(), draft(), configPath)
  expect(Object.values(inputs.declaredPromptSourceOverrides)).toEqual([draft().prompts[0].content])
  expect(fs.readdirSync(path.join(root, label)).sort()).toEqual(before)
  expect(() => readStoryboardSettingsInputs(storage, path.join(root, label), sources(), target(), { ...draft(), prompts: [...draft().prompts, { ...draft().prompts[0], content: "conflict" }] }, configPath)).toThrow()
})
it.each([false, true])("prepares BEFORE first immutable prompt save and bridges only equivalent static/dynamic input (dynamic=%s)", async dynamic => {
  const input = draft(dynamic ? '{% chat role: "system" %}{% assign target = "detail" %}{% include target %}{% endchat %}' : undefined)
  await withBookWriter(path.join(root, label), async () => {
    const confirmation = await selected(input)
    expect(fs.existsSync(path.join(root, label, "prompts"))).toBe(false)
    const handle = await prepareStoryboardSettingsContextTransition(storage, label, root, configPath, sources(), { targetConfig: target(), draft: input, confirmation })
    expect(handle).toBeDefined(); validateStoryboardSettingsContextTransition(handle!)
    writeBookPromptOverride(root, label, input.prompts[0].name, null, input.prompts[0].content)
    expect(await finishStoryboardSettingsContextTransition(handle!)).toMatchObject({ status: "ready", consent: { pages: [{ pageId: "p1" }] } })
  })
})
it("changed dynamic dependency after a declared entry save cannot be reminted from fresh output alone", async () => {
  const input = draft('{% chat role: "system" %}{% assign target = "detail" %}{% include target %}{% endchat %}')
  await withBookWriter(path.join(root, label), async () => {
    const confirmation = await selected(input)
    const handle = await prepareStoryboardSettingsContextTransition(storage, label, root, configPath, sources(), { targetConfig: target(), draft: input, confirmation })
    validateStoryboardSettingsContextTransition(handle!)
    writeBookPromptOverride(root, label, "web_generation_html", null, input.prompts[0].content)
    fs.writeFileSync(path.join(prompts, "detail.liquid"), "Changed dependency")
    const result = await finishStoryboardSettingsContextTransition(handle!)
    expect(result.status).not.toBe("ready"); expect(result).not.toHaveProperty("consent")
  })
})

it("the saved-before receipt excludes prospective overlays and a fixed target cannot hide saved config drift", () => {
  const proposed = target(), input = draft()
  const initial = readStoryboardSettingsPreview(storage, label, root, configPath, sources(), proposed, input)
  const overlay = readStoryboardSettingsPreview(storage, label, root, configPath, { ...sources(), promptSourceOverrides: { [path.join(prompts, "web_generation_html.liquid")]: "Prospective overlay" } }, proposed, input)
  expect(overlay.beforeInputReceipt).toBe(initial.beforeInputReceipt)
  expect(overlay.protection.inputReceipt).not.toBe(initial.protection.inputReceipt)
  fs.writeFileSync(path.join(root, label, "config.yaml"), "default_model: ollama:different-saved-model\n")
  const changed = readStoryboardSettingsPreview(storage, label, root, configPath, sources(), proposed, input)
  expect(changed.protection.inputReceipt).toBe(initial.protection.inputReceipt)
  expect(changed.beforeInputReceipt).not.toBe(initial.beforeInputReceipt)
})
it.each([
  { base: "openai:gpt-4o", line: "base_prompt_model: openai:gpt-4o\n" },
  { base: "the built-in default", line: "" },
])("an unreadable Settings model-choice pointer does not change the non-choice base prompt model ($base)", ({ line }) => {
  fs.appendFileSync(configPath, line)
  const input: StoryboardSettingsDraft = { ...draft(), prompts: [{ ...draft().prompts[0], modelId: "openai:gpt-4o" }] }
  const config = target()
  const destinations = () => Object.keys(readStoryboardSettingsInputs(storage, path.join(root, label), sources(), config, input, configPath).declaredPromptSourceOverrides)
  const readable = destinations()
  const settings = path.join(root, ".adt-studio", "settings")
  fs.mkdirSync(settings, { recursive: true })
  fs.writeFileSync(path.join(settings, "models.json"), "{")
  expect(destinations()).toEqual(readable)
  // Equal to the base prompt model, the prompt keeps its plain folder; otherwise the folder names the model.
  const folders = readable.map(name => path.basename(path.dirname(name)))
  expect(folders).toHaveLength(1)
  if (line) expect(folders[0]).toBe("web_generation_html")
  else expect(folders[0]).toMatch(/^web_generation_html__./)
})
