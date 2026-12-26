import { z } from "zod"

export const STORYBOARD_DESIGN_NODE = "storyboard-design"
export const STORYBOARD_DESIGN_ITEM_ID = "book"
export const STORYBOARD_DESIGN_SCHEMA_VERSION = 3
export const STORYBOARD_DESIGN_TASK_TYPE = "storyboard-design"
export const STORYBOARD_DESIGN_FOUNDATION_PROMPT = "storyboard_design_foundation"
export const STORYBOARD_DESIGN_PLAN_PROMPT = "storyboard_design_plan"
export const STORYBOARD_DESIGN_COMPONENTS_PROMPT = "storyboard_design_components"
export const STORYBOARD_COMPONENT_TAG_PREFIX = "adt-c-"

export const STORYBOARD_COMPONENT_CATEGORIES = ["heading", "callout", "media", "exercise", "layout"] as const
export const StoryboardComponentCategory = z.enum(STORYBOARD_COMPONENT_CATEGORIES)
export type StoryboardComponentCategory = z.infer<typeof StoryboardComponentCategory>

export const STORYBOARD_DESIGN_LIMITS = {
  maxSampledPages: 12,
  maxPagesPerAnchorBuild: 5,
  maxPagesPerBatch: 3,
  maxComponents: 50,
  maxComponentsPerCategory: 15,
  maxComponentsPerBatch: 5,
  maxBuildConcurrency: 4,
  maxCandidatesPerSection: 8,
  minDesignTokens: 3,
  maxDesignTokens: 12,
  maxDesignTokenClassChars: 200,
  maxDesignTokenDescriptionChars: 160,
  maxDescriptionChars: 300,
  maxPartDescriptionChars: 160,
  maxPatternRefs: 32,
  maxPatternRefChars: 64,
  maxSlots: 6,
  maxVariants: 4,
  maxVariantParts: 12,
  maxTemplateChars: 4000,
  maxTemplateElements: 40,
  maxTemplateDepth: 8,
  maxClassChars: 600,
  maxStyleGuideChars: 3000,
  maxExampleChars: 800,
  maxExpansionsPerSection: 50,
  maxExpandedChars: 200_000,
} as const

export const STORYBOARD_DESIGN_MIN_SECTIONS = 8
export const STORYBOARD_COMPONENTS_MIN_SECTIONS = 16

export const StoryboardDesignProgress = {
  preparing: "STORYBOARD_DESIGN_PREPARING",
  components: "STORYBOARD_DESIGN_COMPONENTS",
  fallback: "STORYBOARD_DESIGN_FALLBACK",
  skipped: "STORYBOARD_DESIGN_SKIPPED",
} as const

const ComponentKey = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/).max(32)
const PartName = z.string().regex(/^[a-z][a-z0-9-]*$/).max(32)
const PatternRefs = z.array(z.string().max(STORYBOARD_DESIGN_LIMITS.maxPatternRefChars)).max(STORYBOARD_DESIGN_LIMITS.maxPatternRefs)

export const StoryboardDesignToken = z.object({
  name: PartName,
  classes: z.string().min(1).max(STORYBOARD_DESIGN_LIMITS.maxDesignTokenClassChars),
  description: z.string().max(STORYBOARD_DESIGN_LIMITS.maxDesignTokenDescriptionChars),
})
export type StoryboardDesignToken = z.infer<typeof StoryboardDesignToken>

export const StoryboardComponentSlot = z.object({
  name: PartName,
  description: z.string().max(STORYBOARD_DESIGN_LIMITS.maxPartDescriptionChars),
  required: z.boolean(),
})
export type StoryboardComponentSlot = z.infer<typeof StoryboardComponentSlot>

export const StoryboardComponentVariantPart = z.object({
  part: PartName,
  classes: z.string().max(STORYBOARD_DESIGN_LIMITS.maxClassChars),
})
export type StoryboardComponentVariantPart = z.infer<typeof StoryboardComponentVariantPart>

export const StoryboardComponentVariant = z.object({
  name: PartName,
  description: z.string().max(STORYBOARD_DESIGN_LIMITS.maxPartDescriptionChars),
  parts: z.array(StoryboardComponentVariantPart).max(STORYBOARD_DESIGN_LIMITS.maxVariantParts),
})
export type StoryboardComponentVariant = z.infer<typeof StoryboardComponentVariant>

export const StoryboardComponentDefinition = z.object({
  key: ComponentKey,
  tag: z.string().regex(/^adt-c-[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/),
  category: StoryboardComponentCategory,
  description: z.string().max(STORYBOARD_DESIGN_LIMITS.maxDescriptionChars),
  sectionTypes: PatternRefs,
  roles: PatternRefs,
  hostClasses: z.string().max(STORYBOARD_DESIGN_LIMITS.maxClassChars),
  template: z.string().max(STORYBOARD_DESIGN_LIMITS.maxTemplateChars),
  slots: z.array(StoryboardComponentSlot).min(1).max(STORYBOARD_DESIGN_LIMITS.maxSlots),
  variants: z.array(StoryboardComponentVariant).max(STORYBOARD_DESIGN_LIMITS.maxVariants),
  example: z.string().max(STORYBOARD_DESIGN_LIMITS.maxExampleChars),
})
export type StoryboardComponentDefinition = z.infer<typeof StoryboardComponentDefinition>

export const StoryboardDesignSource = z.object({
  pageId: z.string().min(1),
  pageNumber: z.number().int(),
  imageHash: z.string().min(1),
})
export type StoryboardDesignSource = z.infer<typeof StoryboardDesignSource>

export const StoryboardDesignCoverage = z.object({
  totalPages: z.number().int().min(0),
  sampledPageIds: z.array(z.string()),
  referencePageIds: z.array(z.string()),
  patternCount: z.number().int().min(0),
  coveredPatternCount: z.number().int().min(0),
  omittedPatterns: z.array(z.string()),
  plannedComponents: z.number().int().min(0),
  failedComponents: z.array(z.string()),
  componentsSkipped: z.literal("too-few-sections").optional(),
})
export type StoryboardDesignCoverage = z.infer<typeof StoryboardDesignCoverage>

export const StoryboardDesign = z.object({
  schemaVersion: z.literal(STORYBOARD_DESIGN_SCHEMA_VERSION),
  fingerprint: z.string().min(1),
  sectioningVersions: z.record(z.string(), z.number().int().min(0)),
  provenance: z.object({
    modelId: z.string(),
    foundationPromptName: z.string(),
    planPromptName: z.string(),
    componentsPromptName: z.string(),
    contractVersion: z.number().int(),
  }),
  sources: z.array(StoryboardDesignSource),
  coverage: StoryboardDesignCoverage,
  styleGuide: z.string().max(STORYBOARD_DESIGN_LIMITS.maxStyleGuideChars),
  tokens: z.array(StoryboardDesignToken).max(STORYBOARD_DESIGN_LIMITS.maxDesignTokens),
  components: z.array(StoryboardComponentDefinition).max(STORYBOARD_DESIGN_LIMITS.maxComponents),
})
export type StoryboardDesign = z.infer<typeof StoryboardDesign>

const LLMSlot = z.object({
  name: z.string(),
  description: z.string(),
  required: z.boolean(),
})

export const StoryboardDesignFoundationLLMOutput = z.object({
  reasoning: z.string(),
  style_guide: z.string(),
  tokens: z.array(z.object({
    name: z.string(),
    classes: z.string(),
    description: z.string(),
  })),
})
export type StoryboardDesignFoundationLLMOutput = z.infer<typeof StoryboardDesignFoundationLLMOutput>

export const StoryboardDesignPlanLLMOutput = z.object({
  reasoning: z.string(),
  components: z.array(z.object({
    key: z.string(),
    category: z.string(),
    description: z.string(),
    section_types: z.array(z.string()),
    roles: z.array(z.string()),
    slots: z.array(LLMSlot),
  })),
})
export type StoryboardDesignPlanLLMOutput = z.infer<typeof StoryboardDesignPlanLLMOutput>

export const StoryboardComponentBuildLLMOutput = z.object({
  reasoning: z.string(),
  components: z.array(z.object({
    key: z.string(),
    host_classes: z.string(),
    template: z.string(),
    variants: z.array(z.object({
      name: z.string(),
      description: z.string(),
      parts: z.array(z.object({
        part: z.string(),
        classes: z.string(),
      })),
    })),
    example: z.string(),
  })),
})
export type StoryboardComponentBuildLLMOutput = z.infer<typeof StoryboardComponentBuildLLMOutput>

export const SectionDesignUsage = z.object({
  fingerprint: z.string().min(1),
  version: z.number().int().positive().optional(),
  components: z.array(z.object({
    key: z.string(),
    variant: z.string().optional(),
  })),
  fallback: z.enum(["section-failed"]).optional(),
})
export type SectionDesignUsage = z.infer<typeof SectionDesignUsage>

export const StoryboardDesignAvailability = z.enum(["available", "turned-off", "fixed-layout", "not-applicable", "too-few-sections"])
export type StoryboardDesignAvailability = z.infer<typeof StoryboardDesignAvailability>

export const StoryboardDesignResponse = z.object({
  availability: StoryboardDesignAvailability,
  isPart: z.boolean(),
  version: z.number().int().positive().nullable(),
  design: StoryboardDesign.nullable(),
  previews: z.record(z.string(), z.string()),
})
export type StoryboardDesignResponse = z.infer<typeof StoryboardDesignResponse>
