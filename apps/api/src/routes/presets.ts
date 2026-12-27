import fs from "node:fs"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import yaml from "js-yaml"
import { loadConfig, normalizePersistedSectioningMode } from "@adt/pipeline"
import {
  AppConfig,
  BookLabel,
  DEFAULT_IMAGE_GENERATION_MODEL_ID,
  DEFAULT_LLM_MODEL_ID,
  DEFAULT_OPENAI_TTS_MODEL_ID,
  DefaultModelConfig,
  SetupAssistantModelConfig,
  SpecializedModelDefaultsConfig,
  StyleguideName,
  UpdateDefaultReasoningEffortRequest,
  UpdateTaskModelRequest,
  findReasoningEffortSupport,
  resolveInheritedTaskModel,
  taskConfigPath,
  withApplicableTaskModels,
  type AiModality,
  type ReasoningEffort,
  type ReasoningEffortSupport,
  type TaskModelsResponse,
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

function setTopLevelYamlValue(
  content: string,
  key: string,
  value: string,
): string {
  const line = `${key}: ${JSON.stringify(value)}`
  const matcher = new RegExp(`^${key}:[ \\t]*.*$`, "m")
  return matcher.test(content)
    ? content.replace(matcher, line)
    : `${line}\n${content}`
}

function removeTopLevelYamlValue(content: string, key: string): string {
  return content.replace(new RegExp(`^${key}:[ \\t]*.*(?:\\r?\\n|$)`, "m"), "")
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

  app.get("/config", (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }

    const content = fs.readFileSync(configPath, "utf-8")
    const parsed = yaml.load(content) as Record<string, unknown>
    return c.json({ config: normalizePersistedSectioningMode(parsed) })
  })

  /** Validates before writing and edits config.yaml in place to keep its formatting; null removes the key. */
  function writeModelKey(key: "default_model" | "setup_assistant_model", model: string | null) {
    if (model) assertModelSupported(registry, model, "structured-text")
    const content = fs.readFileSync(configPath, "utf-8")
    if (model) {
      const parsed = yaml.load(content) as Record<string, unknown>
      AppConfig.parse(normalizePersistedSectioningMode({ ...parsed, [key]: model }))
    }
    fs.writeFileSync(configPath, model ? setTopLevelYamlValue(content, key, model) : removeTopLevelYamlValue(content, key), "utf-8")
  }

  // Return the global fallback text-generation model.
  app.get("/config/default-model", (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }

    const parsed = loadConfig(configPath)
    return c.json({ model: parsed.default_model ?? DEFAULT_LLM_MODEL_ID })
  })

  // Update only the fallback model while preserving config.yaml formatting.
  app.put("/config/default-model", async (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }

    const result = DefaultModelConfig.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, { message: "Invalid default model id" })
    }

    writeModelKey("default_model", result.data.model)
    return c.json(result.data)
  })

  app.get("/config/setup-assistant-model", (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }
    const parsed = loadConfig(configPath)
    return c.json({ model: parsed.setup_assistant_model ?? null, defaultModel: parsed.default_model ?? DEFAULT_LLM_MODEL_ID })
  })

  app.put("/config/setup-assistant-model", async (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }
    const result = SetupAssistantModelConfig.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, { message: "Invalid model id" })
    }
    const model = result.data.model
    writeModelKey("setup_assistant_model", model)
    return c.json({ model })
  })

  // Return the global defaults used by image and OpenAI speech generation.
  app.get("/config/specialized-model-defaults", (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }

    const parsed = loadConfig(configPath)
    return c.json({
      imageGeneration:
        parsed.default_image_generation_model ??
        DEFAULT_IMAGE_GENERATION_MODEL_ID,
      speechGeneration:
        parsed.default_speech_generation_model ??
        DEFAULT_OPENAI_TTS_MODEL_ID,
    })
  })

  // Update only specialized defaults while preserving the rest of config.yaml.
  app.put("/config/specialized-model-defaults", async (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }

    const result = SpecializedModelDefaultsConfig.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, {
        message: "Invalid specialized model defaults",
      })
    }

    assertModelSupported(registry, result.data.imageGeneration, "image")

    const content = fs.readFileSync(configPath, "utf-8")
    const parsed = yaml.load(content) as Record<string, unknown>
    AppConfig.parse(normalizePersistedSectioningMode({
      ...parsed,
      default_image_generation_model: result.data.imageGeneration,
      default_speech_generation_model: result.data.speechGeneration,
    }))

    const withImageModel = setTopLevelYamlValue(
      content,
      "default_image_generation_model",
      result.data.imageGeneration,
    )
    const updated = setTopLevelYamlValue(
      withImageModel,
      "default_speech_generation_model",
      result.data.speechGeneration,
    )
    fs.writeFileSync(configPath, updated, "utf-8")

    return c.json(result.data)
  })

  const readTaskModels = (content: string): TaskModelsResponse => {
    // Show what runs: OpenAI task pins don't apply under another provider's default.
    const configured = AppConfig.parse(normalizePersistedSectioningMode(yaml.load(content)))
    const parsed = withApplicableTaskModels(configured)
    return {
      defaultModel: parsed.default_model ?? DEFAULT_LLM_MODEL_ID,
      defaultReasoningEffort: parsed.default_reasoning_effort ?? null,
      tasks: listTaskModels(parsed),
      // A book may set its own default LLM, so its screen needs the pins as written.
      configuredTasks: listTaskModels(configured),
    }
  }

  app.get("/config/task-models", (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }
    return c.json(readTaskModels(fs.readFileSync(configPath, "utf-8")))
  })

  app.put("/config/task-models", async (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }

    const result = UpdateTaskModelRequest.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, { message: "Invalid task model" })
    }

    const content = fs.readFileSync(configPath, "utf-8")
    const current = readTaskModels(content)
    const task = current.tasks.find((entry) => entry.id === result.data.id)
    if (!task) {
      throw new HTTPException(404, { message: `Unknown task: ${result.data.id}` })
    }
    const { model, reasoningEffort } = result.data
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
    const response = readTaskModels(updated)
    fs.writeFileSync(configPath, updated, "utf-8")

    return c.json(response)
  })

  app.put("/config/default-reasoning-effort", async (c) => {
    if (!fs.existsSync(configPath)) {
      throw new HTTPException(404, { message: "Global config not found" })
    }

    const result = UpdateDefaultReasoningEffortRequest.safeParse(await c.req.json())
    if (!result.success) {
      throw new HTTPException(400, { message: "Invalid reasoning effort" })
    }

    let updated: string
    try {
      updated = setYamlPathValue(
        fs.readFileSync(configPath, "utf-8"),
        ["default_reasoning_effort"],
        result.data.reasoningEffort,
      )
    } catch (error) {
      if (error instanceof ConfigYamlEditError) {
        throw new HTTPException(409, { message: error.message })
      }
      throw error
    }
    const response = readTaskModels(updated)
    fs.writeFileSync(configPath, updated, "utf-8")

    return c.json(response)
  })

  return app
}
