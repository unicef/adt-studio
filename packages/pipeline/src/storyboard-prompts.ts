import type { PromptEngine } from "@adt/llm"
import { inputSignature } from "./output-freshness.js"
import type { AppConfig } from "@adt/types"
import { buildRenderStrategyResolver, type ComponentRenderTarget, type StoryboardDesignAccess, type StoryboardDesignAccessMap } from "./web-rendering.js"

export const STORYBOARD_DESIGN_PARTIAL = "_storyboard_design"
export const STORYBOARD_COMPONENTS_PARTIAL = "_storyboard_components"

export interface StoryboardPrompts {
  receivesDesign: (config: ComponentRenderTarget) => boolean
  supportsComponents: (config: ComponentRenderTarget) => boolean
  identity: (promptNames: string[], modelId: string) => string
}

const UNMAPPED_SECTION_TYPE = "\u0000unmapped"

function accessKey({ renderType, promptName, modelId }: ComponentRenderTarget): string {
  return JSON.stringify([renderType, promptName, modelId])
}

export function storyboardDesignAccessFor(
  access: StoryboardDesignAccessMap | undefined,
  config: ComponentRenderTarget,
): StoryboardDesignAccess | undefined {
  return access?.[accessKey(config)]
}

export function storyboardDesignAccessOf(
  prompts: Pick<StoryboardPrompts, "receivesDesign" | "supportsComponents">,
  targets: ComponentRenderTarget[],
): StoryboardDesignAccessMap {
  const access: Record<string, StoryboardDesignAccess> = {}
  for (const target of targets) {
    if (prompts.supportsComponents(target)) access[accessKey(target)] = "components"
    else if (prompts.receivesDesign(target)) access[accessKey(target)] = "guide"
  }
  return access
}

export function storyboardDesignAccess(
  prompts: Pick<StoryboardPrompts, "receivesDesign" | "supportsComponents">,
  config: AppConfig,
): StoryboardDesignAccessMap {
  const resolveRenderConfig = buildRenderStrategyResolver(config)
  return storyboardDesignAccessOf(
    prompts,
    [...Object.keys(config.section_render_strategies ?? {}), UNMAPPED_SECTION_TYPE].map(resolveRenderConfig),
  )
}

export function createStoryboardPrompts(
  engine: Pick<PromptEngine, "sources">,
  preparationEngine: Pick<PromptEngine, "sources"> = engine,
): StoryboardPrompts {
  const partialsByPrompt = new Map<string, Set<string>>()
  const includesPartial = ({ promptName, modelId }: ComponentRenderTarget, partials: string[]): boolean => {
    const key = JSON.stringify([promptName, modelId])
    let included = partialsByPrompt.get(key)
    if (!included) {
      try {
        included = new Set(engine.sources(promptName, { modelId }).map((source) => source.name))
      } catch {
        included = new Set()
      }
      partialsByPrompt.set(key, included)
    }
    return partials.some((partial) => included.has(partial))
  }
  return {
    receivesDesign: (config) =>
      (config.renderType === "llm" || config.renderType === "activity")
      && includesPartial(config, [STORYBOARD_DESIGN_PARTIAL, STORYBOARD_COMPONENTS_PARTIAL]),
    supportsComponents: (config) => config.renderType === "llm" && includesPartial(config, [STORYBOARD_COMPONENTS_PARTIAL]),
    identity: (promptNames, modelId) => inputSignature(promptNames.map((promptName) => preparationEngine.sources(promptName, { modelId }))),
  }
}