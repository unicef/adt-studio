import fs from "node:fs"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import yaml from "js-yaml"
import { normalizePersistedSectioningMode, withApplicableChoices, withChoicesSnapshot } from "@adt/pipeline"
import { commitModelChoices, readModelChoices, type ModelChoiceChange } from "@adt/storage"
import {
  AppConfig,
  BookLabel,
  DEFAULT_IMAGE_GENERATION_MODEL_ID,
  DEFAULT_LLM_MODEL_ID,
  DEFAULT_OPENAI_TTS_MODEL_ID,
  DefaultModelWrite,
  DefaultReasoningEffortWrite,
  ResetModelChoicesRequest,
  SetupAssistantModelWrite,
  SpecializedModelDefaultsWrite,
  StyleguideName,
  TaskModelWrite,
  findReasoningEffortSupport,
  resolveInheritedTaskModel,
  taskChoicePath,
  taskConfigPath,
  type AiModality,
  type ReasoningEffort,
  type ReasoningEffortSupport,
  type ModelChoicesSnapshot,
  type TaskModelsWithChoicesResponse,
} from "@adt/types"
import {
  AiProviderError,
  getDefaultProviderRegistry,
  resolveModelIdFor,
  type ProviderRegistry,
} from "@adt/llm"
import {
  getStyleguideSearchDirs,
  getWritableStyleguidesDir,
  resolveStyleguideSource,
  StyleguideWriteError,
  writeStyleguideFiles,
} from "../services/styleguide.js"
import { ConfigYamlEditError, setYamlPathValue } from "../services/config-yaml.js"
import { listTaskModels } from "../services/task-models.js"

function assertModelSupported(
  registry: ProviderRegistry,
  modelId: string,
  modality: AiModality,
): void {
  try {
    resolveModelIdFor(registry, modelId, modality)
  } catch (error) {
    if (AiProviderError.is(error)) {
      throw new HTTPException(400, { message: error.message })
    }
    throw error
  }
}

function reasoningEffortSupportOf(registry: ProviderRegistry, modelId: string): ReasoningEffortSupport | null {
  const parsed = resolveModelIdFor(registry, modelId, "structured-text")
  const capabilities = registry.get(parsed.providerId).manifest.capabilities["structured-text"]
  return findReasoningEffortSupport(capabilities?.reasoningEfforts, parsed.modelId)
}

function assertReasoningEffortSupported(
  modelId: string,
  support: ReasoningEffortSupport | null,
  effort: ReasoningEffort,
): void {
  if (!support) {
    throw new HTTPException(400, { message: `${modelId} does not support a reasoning effort setting` })
  }
  if (!support.efforts.includes(effort)) {
    throw new HTTPException(400, {
      message: `${modelId} does not support reasoning effort "${effort}" (supported: ${support.efforts.join(", ")})`,
    })
  }
}

function optionalBookLabel(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const parsed = BookLabel.safeParse(value)
  if (!parsed.success) {
    throw new HTTPException(400, { message: "Invalid book label" })
  }
  return parsed.data
}

function throwStyleguideWriteError(error: unknown): never {
  if (error instanceof StyleguideWriteError) {
    throw new HTTPException(500, { message: error.message })
  }
  throw error
}

export function createPresetRoutes(
  configPath: string,
  booksDir: string,
  registry: ProviderRegistry = getDefaultProviderRegistry(),
): Hono {
  const app = new Hono()

  app.get("/styleguides", (c) => {
    const bookLabel = optionalBookLabel(c.req.query("book"))
    const names = new Set<string>()
    for (const { dir } of getStyleguideSearchDirs(configPath, booksDir, bookLabel)) {
      if (!fs.existsSync(dir)) continue
      for (const filename of fs.readdirSync(dir)) {
        if (!filename.endsWith(".md")) continue
        const name = filename.replace(/\.md$/, "")
        if (StyleguideName.safeParse(name).success) names.add(name)
      }
    }
    return c.json({ styleguides: [...names].sort() })
  })

  app.get("/styleguides/:name/preview", (c) => {
    const parsed = StyleguideName.safeParse(c.req.param("name"))
    if (!parsed.success) {
      throw new HTTPException(400, { message: "Invalid styleguide name" })
    }
    const name = parsed.data
    const source = resolveStyleguideSource(
      name,
      configPath,
      booksDir,
      optionalBookLabel(c.req.query("book")),
    )
    if (!source) {
      throw new HTTPException(404, { message: `Styleguide not found: ${name}` })
    }
    if (source.previewPath) {
      return c.json({ name, html: fs.readFileSync(source.previewPath, "utf-8") })
    }

    const md = fs.readFileSync(source.markdownPath, "utf-8")
    const escapedMd = md
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
    const codeBlocks: string[] = []
    const withPlaceholders = escapedMd.replace(
      /```(\w*)\n([\s\S]*?)```/g,
      (_match, _lang, code) => {
        const idx = codeBlocks.length
        codeBlocks.push(`<pre style="background:#f3f4f6;border-radius:0.5rem;padding:1rem;overflow-x:auto;font-size:0.8rem;line-height:1.5;margin:0.75rem 0;"><code>${code}</code></pre>`)
        return `\x00CODEBLOCK${idx}\x00`
      },
    )
    const bodyHtml = withPlaceholders
      .replace(/^### (.+)$/gm, '<h3 style="font-size:1.1rem;font-weight:700;margin:1.5rem 0 0.5rem;">$1</h3>')
      .replace(/^## (.+)$/gm, '<h2 style="font-size:1.3rem;font-weight:700;margin:2rem 0 0.75rem;border-bottom:1px solid #e5e7eb;padding-bottom:0.5rem;">$1</h2>')
      .replace(/^# (.+)$/gm, '<h1 style="font-size:1.6rem;font-weight:800;margin:0 0 1rem;">$1</h1>')
      .replace(/\n\n/g, '</p><p style="margin:0.5rem 0;line-height:1.6;">')
      .replace(/\x00CODEBLOCK(\d+)\x00/g, (_match, idx) => codeBlocks[Number(idx)])
    const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>Styleguide — ${name}</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;max-width:56rem;margin:0 auto;padding:2rem;color:#1f2937;font-size:0.95rem;}
table{border-collapse:collapse;width:100%;margin:0.75rem 0;}th,td{border:1px solid #e5e7eb;padding:0.4rem 0.75rem;text-align:left;font-size:0.85rem;}th{background:#f9fafb;font-weight:600;}</style>
</head><body><p style="margin:0.5rem 0;line-height:1.6;">${bodyHtml}</p></body></html>`
    return c.json({ name, html })
  })

  app.post("/styleguides/upload", async (c) => {
    const body = await c.req.parseBody()
    const file = body["file"]
    if (!(file instanceof File)) {
      throw new HTTPException(400, { message: "Missing file" })
    }
    if (!file.name.endsWith(".md")) {
      throw new HTTPException(400, { message: "Only .md files are accepted" })
    }
    const parsed = StyleguideName.safeParse(file.name.replace(/\.md$/, ""))
    if (!parsed.success) {
      throw new HTTPException(400, { message: "Invalid styleguide name" })
    }
    try {
      writeStyleguideFiles({
        dir: getWritableStyleguidesDir(booksDir),
        name: parsed.data,
        content: await file.text(),
      })
    } catch (error) {
      throwStyleguideWriteError(error)
    }
    return c.json({ name: parsed.data })
  })

  /** The shipped file as written, normalized in memory only. Never written here. */
  const shippedRaw = (): unknown => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }
    return normalizePersistedSectioningMode(yaml.load(fs.readFileSync(configPath, "utf-8")))
  }

  /** Values and revision from ONE read of the committed choices, so a response
   * never pairs a value with a revision it was not resolved from. */
  const withChoices = (raw: unknown, choices: ModelChoicesSnapshot): unknown => withChoicesSnapshot(raw, choices)
  const resolved = (choices: ModelChoicesSnapshot): AppConfig =>
    withApplicableChoices(AppConfig.parse(withChoices(shippedRaw(), choices)), choices, null)

  /** Validate the whole resolved config with the changes applied, then commit
   * them as one revision. Nothing is written when validation fails. */
  function commitChoices(expectedRevision: number, changes: ModelChoiceChange[]): ModelChoicesSnapshot {
    const raw = shippedRaw()
    const current = readModelChoices(booksDir)
    const proposed: ModelChoicesSnapshot = {
      ...current,
      fields: { ...current.fields },
      tasks: Object.fromEntries(Object.entries(current.tasks ?? {}).map(([id, paths]) => [id, { ...paths }])),
    }
    for (const change of changes) {
      const task = /^tasks\.([^.]+)\.(model|reasoning_effort)$/.exec(change.field)
      const paths = task ? proposed.tasks?.[task[1]] : undefined
      const previous = task ? paths?.[task[2] as "model" | "reasoning_effort"] : current.fields[change.field as keyof ModelChoicesSnapshot["fields"]]
      if (!previous) throw new HTTPException(400, { message: `Unknown setting: ${change.field}` })
      const next = change.action === "reset"
        ? { state: "absent" as const, changedAt: previous.changedAt }
        : { state: "user" as const, value: change.value, changedAt: current.revision + 1 }
      if (task) paths![task[2] as "model" | "reasoning_effort"] = next
      else proposed.fields[change.field as keyof ModelChoicesSnapshot["fields"]] = next
    }
    AppConfig.parse(withChoices(raw, proposed))
    return commitModelChoices(booksDir, expectedRevision, changes)
  }

  app.get("/config", (c) => {
    const choices = readModelChoices(booksDir)
    return c.json({ config: withChoices(shippedRaw(), choices) })
  })

  app.get("/config/model-choices", (c) => c.json(readModelChoices(booksDir)))

  // Reset removes the user's choices and records a new revision; the shipped
  // value applies again. It never writes a merged defaults file.
  app.post("/config/model-choices/reset", async (c) => {
    const result = ResetModelChoicesRequest.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, { message: "Invalid reset request" })
    }
    shippedRaw()
    const choices = commitChoices(
      result.data.expectedRevision,
      result.data.fields.map((field) => ({ field, action: "reset" as const })),
    )
    return c.json(choices)
  })

  // Return the global fallback text-generation model.
  app.get("/config/default-model", (c) => {
    const choices = readModelChoices(booksDir)
    const parsed = resolved(choices)
    return c.json({ model: parsed.default_model ?? DEFAULT_LLM_MODEL_ID, choices })
  })

  // Record the choice in the Settings overlay; the shipped file is never written.
  app.put("/config/default-model", async (c) => {
    shippedRaw()
    const result = DefaultModelWrite.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, { message: "Invalid default model id" })
    }
    assertModelSupported(registry, result.data.model, "structured-text")
    const choices = commitChoices(result.data.expectedRevision, [
      { field: "default_model", action: "set", value: result.data.model },
    ])
    return c.json({ model: resolved(choices).default_model ?? DEFAULT_LLM_MODEL_ID, choices })
  })

  app.get("/config/setup-assistant-model", (c) => {
    const choices = readModelChoices(booksDir)
    const parsed = resolved(choices)
    return c.json({ model: parsed.setup_assistant_model ?? null, defaultModel: parsed.default_model ?? DEFAULT_LLM_MODEL_ID, choices })
  })

  // `model: null` is an explicit choice to use the default LLM.
  app.put("/config/setup-assistant-model", async (c) => {
    shippedRaw()
    const result = SetupAssistantModelWrite.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, { message: "Invalid model id" })
    }
    if (result.data.model) assertModelSupported(registry, result.data.model, "structured-text")
    const choices = commitChoices(result.data.expectedRevision, [
      { field: "setup_assistant_model", action: "set", value: result.data.model },
    ])
    const parsed = resolved(choices)
    return c.json({ model: parsed.setup_assistant_model ?? null, defaultModel: parsed.default_model ?? DEFAULT_LLM_MODEL_ID, choices })
  })

  const specializedDefaults = (choices: ModelChoicesSnapshot) => {
    const parsed = resolved(choices)
    return {
      imageGeneration: parsed.default_image_generation_model ?? DEFAULT_IMAGE_GENERATION_MODEL_ID,
      speechGeneration: parsed.default_speech_generation_model ?? DEFAULT_OPENAI_TTS_MODEL_ID,
      choices,
    }
  }

  // Return the global defaults used by image and OpenAI speech generation.
  app.get("/config/specialized-model-defaults", (c) => c.json(specializedDefaults(readModelChoices(booksDir))))

  // Only the fields sent become choices; an untouched field keeps its state.
  app.put("/config/specialized-model-defaults", async (c) => {
    shippedRaw()
    const result = SpecializedModelDefaultsWrite.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, {
        message: "Invalid specialized model defaults",
      })
    }
    const { imageGeneration, speechGeneration, expectedRevision } = result.data
    if (imageGeneration !== undefined) assertModelSupported(registry, imageGeneration, "image")
    const changes: ModelChoiceChange[] = []
    if (imageGeneration !== undefined) changes.push({ field: "default_image_generation_model", action: "set", value: imageGeneration })
    if (speechGeneration !== undefined) changes.push({ field: "default_speech_generation_model", action: "set", value: speechGeneration })
    return c.json(specializedDefaults(commitChoices(expectedRevision, changes)))
  })

  const readTaskModels = (content: string, choices: ModelChoicesSnapshot): TaskModelsWithChoicesResponse => {
    // Show what runs: OpenAI task pins don't apply under another provider's default.
    const configured = AppConfig.parse(withChoices(normalizePersistedSectioningMode(yaml.load(content)), choices))
    const parsed = withApplicableChoices(configured, choices, null)
    return {
      defaultModel: parsed.default_model ?? DEFAULT_LLM_MODEL_ID,
      defaultReasoningEffort: parsed.default_reasoning_effort ?? null,
      tasks: listTaskModels(parsed),
      // A book may set its own default LLM, so its screen needs the pins as written.
      configuredTasks: listTaskModels(configured),
      choices,
    }
  }

  app.get("/config/task-models", (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }
    return c.json(readTaskModels(fs.readFileSync(configPath, "utf-8"), readModelChoices(booksDir)))
  })

  app.put("/config/task-models", async (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }

    const result = TaskModelWrite.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, { message: "Invalid task model" })
    }

    const content = fs.readFileSync(configPath, "utf-8")
    const choices = readModelChoices(booksDir)
    const current = readTaskModels(content, choices)
    const task = current.tasks.find((entry) => entry.id === result.data.id)
    if (!task) {
      throw new HTTPException(404, { message: `Unknown task: ${result.data.id}` })
    }
    const { model, reasoningEffort, expectedRevision } = result.data
    if (model) {
      assertModelSupported(registry, model, "structured-text")
    }
    const effectiveModel =
      (model === undefined ? task.model : model) ??
      resolveInheritedTaskModel(
        task,
        (taskId) => current.tasks.find((entry) => entry.id === taskId)?.model,
        current.defaultModel,
      ).model
    const effectiveEffort = reasoningEffort === undefined ? task.reasoningEffort : reasoningEffort
    if (effectiveEffort) {
      const support = reasoningEffortSupportOf(registry, effectiveModel)
      // A saved effort may stay on a model with no effort setting: the pipeline
      // ignores it there, and it applies again under a model that has one. An
      // effort this request sets must still be one the model accepts.
      const keepsSavedEffort = reasoningEffort === undefined && !support
      if (!keepsSavedEffort) assertReasoningEffortSupported(effectiveModel, support, effectiveEffort)
    }

    if (task.kind === "step") {
      // A built-in step task's choices are kept in the Settings overlay with
      // the revision the client loaded; the shipped file is never written.
      const changes: ModelChoiceChange[] = []
      if (model !== undefined) changes.push({ field: taskChoicePath(task.configKey, "model"), action: "set", value: model })
      if (reasoningEffort !== undefined) changes.push({ field: taskChoicePath(task.configKey, "reasoning_effort"), action: "set", value: reasoningEffort })
      const committed = commitChoices(expectedRevision, changes)
      return c.json(readTaskModels(fs.readFileSync(configPath, "utf-8"), committed))
    }

    // Render strategies are not yet Settings choices (a later S cut): their
    // pins are still edited in the shipped file, as before.
    let updated = content
    try {
      if (model !== undefined) {
        updated = setYamlPathValue(updated, taskConfigPath(task, "model"), model)
      }
      if (reasoningEffort !== undefined) {
        updated = setYamlPathValue(updated, taskConfigPath(task, "reasoning_effort"), reasoningEffort)
      }
    } catch (error) {
      if (error instanceof ConfigYamlEditError) {
        throw new HTTPException(409, { message: error.message })
      }
      throw error
    }
    const response = readTaskModels(updated, choices)
    fs.writeFileSync(configPath, updated, "utf-8")

    return c.json(response)
  })

  // `null` is an explicit "no default effort"; `"none"` is its own value.
  app.put("/config/default-reasoning-effort", async (c) => {
    shippedRaw()
    const result = DefaultReasoningEffortWrite.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, { message: "Invalid reasoning effort" })
    }
    const choices = commitChoices(result.data.expectedRevision, [
      { field: "default_reasoning_effort", action: "set", value: result.data.reasoningEffort },
    ])
    return c.json(readTaskModels(fs.readFileSync(configPath, "utf-8"), choices))
  })

  return app
}
