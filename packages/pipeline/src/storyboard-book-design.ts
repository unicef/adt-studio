import path from "node:path"
import { createPromptEngine, type LLMModel, type PromptEngine } from "@adt/llm"
import { resolveBookPaths, type Storage } from "@adt/storage"
import type { AppConfig } from "@adt/types"
import { buildBookFontsPromptContext } from "./fonts-bundle.js"
import { activeSectioningPages } from "./sectioning-window.js"
import { createStoryboardPromptEngine, type StoryboardCapturedInputs, type StoryboardInputSources } from "./storyboard-captured-inputs.js"
import {
  observeStoryboardDesign,
  resolveStoryboardDesign,
  storyboardComponentsEnabled,
  storyboardDesignSnapshot,
  type StoryboardDesignResolution,
} from "./storyboard-design.js"
import { observePartStoryboardDesign, preparePartStoryboardDesign } from "./storyboard-design-parts.js"
import { createStoryboardPrompts, storyboardDesignAccess } from "./storyboard-prompts.js"
import { readTypography } from "./typography.js"
import type { StoryboardDesignAccessMap, StoryboardDesignSnapshot } from "./web-rendering.js"

export interface StoryboardBookDesign {
  snapshot?: StoryboardDesignSnapshot
  pendingAccess?: StoryboardDesignAccessMap
}

export interface StoryboardDesignPreparation {
  createModel: (modelId: string, promptEngine: PromptEngine, config: AppConfig) => LLMModel
  onProgress?: (message: string) => void
  onResolved?: (resolution: StoryboardDesignResolution) => void
}

export function storyboardBookDesign(
  resolution: StoryboardDesignResolution | undefined,
  captured: StoryboardCapturedInputs,
): StoryboardBookDesign {
  if (resolution?.mode !== "components") return {}
  return { snapshot: storyboardDesignSnapshot(resolution, createStoryboardPrompts(createStoryboardPromptEngine(captured)), captured.config) }
}

export async function prepareStoryboardBookDesign(options: {
  storage: Storage
  label: string
  booksDir: string
  config: AppConfig
  captured?: StoryboardCapturedInputs
  inputSources: StoryboardInputSources
  reuseOnly: boolean
  preparation: StoryboardDesignPreparation
  signal?: AbortSignal
}): Promise<StoryboardDesignResolution> {
  const { storage, config, captured, preparation, signal } = options
  const { bookDir } = resolveBookPaths(options.label, options.booksDir)
  const { promptsDir } = options.inputSources
  const promptEngine = createPromptEngine(
    [path.join(bookDir, "prompts"), ...(promptsDir ? [promptsDir] : [])],
    { basePromptModelId: config.base_prompt_model },
  )
  const resolution = await resolveStoryboardDesign({
    storage,
    config,
    prompts: createStoryboardPrompts(captured ? createStoryboardPromptEngine(captured) : promptEngine, promptEngine),
    resolveModel: (modelId) => preparation.createModel(modelId, promptEngine, config),
    reuseOnly: options.reuseOnly || preparePartStoryboardDesign(bookDir, storage).isPart,
    ...(!options.reuseOnly && storyboardComponentsEnabled(config) && bookDesignInputs(storage, config, bookDir, captured)),
    signal,
    onProgress: preparation.onProgress,
  })
  preparation.onResolved?.(resolution)
  return resolution
}

export function observeStoryboardBookDesign(options: {
  storage: Storage
  label: string
  booksDir: string
  captured: StoryboardCapturedInputs
}): StoryboardBookDesign {
  const { storage, captured } = options
  const { config } = captured
  if (!storyboardComponentsEnabled(config)) return {}
  const { bookDir } = resolveBookPaths(options.label, options.booksDir)
  const prompts = createStoryboardPrompts(
    createStoryboardPromptEngine(captured),
    createPromptEngine([...captured.prompts.roots], { basePromptModelId: config.base_prompt_model }),
  )
  const resolution = observeStoryboardDesign({
    storage,
    config,
    prompts,
    part: observePartStoryboardDesign(bookDir, storage),
    ...bookDesignInputs(storage, config, bookDir, captured),
  })
  return resolution === "pending"
    ? { pendingAccess: storyboardDesignAccess(prompts, config) }
    : { snapshot: storyboardDesignSnapshot(resolution, prompts, config) }
}

function bookDesignInputs(storage: Storage, config: AppConfig, bookDir: string, captured: StoryboardCapturedInputs | undefined) {
  return {
    pages: activeSectioningPages(storage, config, bookDir),
    styleguide: captured?.styleguide.content,
    typography: readTypography(storage),
    bookFonts: buildBookFontsPromptContext(storage),
  }
}