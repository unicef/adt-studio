import fs from "node:fs"
import path from "node:path"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import { parseBookLabel, StoryboardDesignResponse, type StoryboardDesign } from "@adt/types"
import { createBookStorage } from "@adt/storage"
import { createPromptEngine } from "@adt/llm"
import {
  activeSectioningPages,
  createStoryboardPrompts,
  expandStoryboardComponents,
  loadBookConfig,
  readStoryboardDesign,
  requiredPartRange,
  storyboardDesignAvailability,
} from "@adt/pipeline"

function safeParseLabel(label: string): string {
  try {
    return parseBookLabel(label)
  } catch (err) {
    throw new HTTPException(400, { message: err instanceof Error ? err.message : String(err) })
  }
}

function componentPreviews(design: StoryboardDesign): Record<string, string> {
  return Object.fromEntries(design.components.flatMap((component) => {
    const expanded = expandStoryboardComponents(component.example, design.components)
    return expanded.errors.length === 0 ? [[component.key, expanded.html]] : []
  }))
}

export function createStoryboardDesignRoutes(booksDir: string, promptsDir: string, configPath?: string): Hono {
  const app = new Hono()

  app.get("/books/:label/storyboard-design", (c) => {
    const label = safeParseLabel(c.req.param("label"))
    const bookDir = path.join(path.resolve(booksDir), label)
    if (!fs.existsSync(path.join(bookDir, `${label}.db`))) {
      throw new HTTPException(404, { message: `Book not found: ${label}` })
    }
    const config = loadBookConfig(label, booksDir, configPath)
    const prompts = createStoryboardPrompts(
      createPromptEngine([path.join(bookDir, "prompts"), promptsDir], { basePromptModelId: config.base_prompt_model }),
    )
    const storage = createBookStorage(label, booksDir)
    try {
      const stored = readStoryboardDesign(storage)
      const isPart = requiredPartRange(bookDir) !== null
      return c.json(StoryboardDesignResponse.parse({
        availability: storyboardDesignAvailability(config, prompts, isPart ? undefined : storage, isPart ? undefined : activeSectioningPages(storage, config, bookDir)),
        isPart,
        version: stored?.version ?? null,
        design: stored?.design ?? null,
        previews: stored ? componentPreviews(stored.design) : {},
      }))
    } finally {
      storage.close()
    }
  })

  return app
}