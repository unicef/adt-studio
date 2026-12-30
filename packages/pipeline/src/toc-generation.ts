import type {
  AppConfig,
  ContentNodeData,
  PageSectioningSection,
  PromptPrecedence,
  TocEntry,
  TocGenerationOutput,
} from "@adt/types"
import {
  tocLLMSchema,
  WebRenderingOutput,
  DEFAULT_BASE_PROMPT_MODEL_ID,
  DEFAULT_LLM_MAX_RETRIES,
  isHeadingRole,
  headingLevelForRole,
} from "@adt/types"
import { captureTaskPromptInput, type FrozenPromptInput, type LLMModel } from "@adt/llm"
import type { Storage, PageData } from "@adt/storage"
import { buildLanguageContext } from "./language-context.js"
import { stripHtml } from "./glossary.js"
import { withLegacyRenderingOwnership, getRenderSectioning, getSemanticSectioning, resolveRenderedSection } from "./render-sectioning.js"
import { resolveReadingOrder } from "./reading-order.js"
import { LEGACY_PROMPT_PRECEDENCE } from "./easy-read.js"

export interface TocGenerationConfig {
  promptName: string
  modelId: string
  maxRetries: number
  language: string
  mode: "extract" | "dynamic"
}

export function buildTocGenerationConfig(
  appConfig: AppConfig,
  language: string,
): TocGenerationConfig {
  return {
    promptName: appConfig.toc_generation?.prompt ?? "toc_generation",
    modelId:
      appConfig.toc_generation?.model ??
      appConfig.default_model ??
      "openai:gpt-4.1",
    maxRetries: appConfig.toc_generation?.max_retries ?? DEFAULT_LLM_MAX_RETRIES,
    language,
    mode: appConfig.toc_mode ?? "extract",
  }
}

export interface TocHeading {
  sectionId: string
  title: string
  textId: string
  roleType: string
  headingLevel: number | null
  pageNumber: number | null
}

/** Find the first heading leaf anywhere within a section's node tree. */
function findFirstHeading(section: PageSectioningSection): ContentNodeData | null {
  const stack: ContentNodeData[] = [...section.nodes]
  while (stack.length > 0) {
    const node = stack.shift()!
    if (node.isPruned) continue
    if (isHeadingRole(node.role)) return node
    if (node.children) stack.unshift(...node.children)
  }
  return null
}

/**
 * Collect all section headings and any original TOC page text from storage.
 */
export function collectHeadingsAndToc(
  storage: Storage,
  pages: PageData[],
): { headings: TocHeading[]; originalTocText: string | null } {
  const headings: TocHeading[] = []
  let originalTocText: string | null = null

  for (const page of pages) {
    const sectioning = getRenderSectioning(storage, page.pageId)
    if (!sectioning) continue

    // Check for TOC page — collect its rendered text.
    const hasTocSection = sectioning.sections.some(
      (s) => s.sectionType === "table_of_contents" && !s.isPruned,
    )
    if (hasTocSection && originalTocText === null) {
      const renderRow = storage.getLatestNodeData("web-rendering", page.pageId)
      if (renderRow) {
        const renderParsed = WebRenderingOutput.safeParse(renderRow.data)
        if (renderParsed.success) {
          const rendering = withLegacyRenderingOwnership(storage, page.pageId, renderParsed.data)
          const tocHtml = rendering.sections
            .filter((s) => {
              const meta = resolveRenderedSection(s, sectioning.sections, rendering.sections)
              return meta?.sectionType === "table_of_contents" && !meta.isPruned
            })
            .map((s) => s.html)
            .join(" ")
          const text = stripHtml(tocHtml)
          if (text.length > 0) originalTocText = text
        }
      }
    }

  }

  // Collect the first heading of each section, in reading order — the LLM is
  // asked to produce a table of contents, so it must see the book as a reader
  // does. The resolver already drops pruned sections and any section with no
  // rendered HTML (which would have no valid href).
  const semanticSectionsByPage = new Map<string, PageSectioningSection[] | null>()
  for (const item of resolveReadingOrder(storage, { includeQuizzes: false }).items) {
    if (item.kind !== "section") continue
    const section = item.section

    let heading = findFirstHeading(section)
    if (!heading && section.sectionType === "fixed-layout-page") {
      // Fixed-layout pages render from a positioned tree that has no heading
      // roles; read the semantic page-sectioning tree for the page instead.
      if (!semanticSectionsByPage.has(item.pageId)) {
        semanticSectionsByPage.set(
          item.pageId,
          getSemanticSectioning(storage, item.pageId)?.sections ?? null,
        )
      }
      for (const s of semanticSectionsByPage.get(item.pageId) ?? []) {
        const h = findFirstHeading(s)
        if (h) {
          heading = h
          break
        }
      }
    }
    if (!heading) continue

    headings.push({
      sectionId: section.sectionId,
      title: heading.text ?? "",
      textId: heading.nodeId,
      roleType: heading.role ?? "heading",
      headingLevel: heading.headingLevel ?? headingLevelForRole(heading.role),
      pageNumber: section.pageNumber,
    })
  }

  return { headings, originalTocText }
}

/**
 * The TOC prompt input, captured once through the SPEC-0011 producer with the
 * production legacy precedence: generation renders only these bytes and B6
 * evidence names them, so both describe one resolution.
 */
export function captureTocPromptInput(
  appConfig: AppConfig,
  config: TocGenerationConfig,
  roots: { book: string; prompts: string },
  precedence: PromptPrecedence = LEGACY_PROMPT_PRECEDENCE,
): FrozenPromptInput {
  return captureTaskPromptInput({
    name: config.promptName,
    task: "toc_generation",
    model: { effective: config.modelId, source: appConfig.toc_generation?.model ? { kind: "own" } : { kind: "default" } },
    basePromptModelId: appConfig.base_prompt_model ?? DEFAULT_BASE_PROMPT_MODEL_ID,
    roots,
    precedence,
  })
}

/** Everything one TOC generation consumes, read once from storage. */
export interface PreparedTocGeneration {
  /** First headings in reading order; they also shape the entries. */
  headings: TocHeading[]
  /** The provider request, or null when there is no heading and no call is made. */
  request: { context: Record<string, unknown>; maxTokens: number } | null
}

export function prepareTocGeneration(
  storage: Storage,
  pages: PageData[],
  config: TocGenerationConfig,
): PreparedTocGeneration {
  const { headings, originalTocText } = collectHeadingsAndToc(storage, pages)
  if (headings.length === 0) return { headings, request: null }
  return {
    headings,
    request: {
      context: {
        ...buildLanguageContext(config.language),
        headings: headings.map((h) => ({
          sectionId: h.sectionId,
          title: h.title,
          textType: h.roleType,
          ...(h.headingLevel !== null && { headingLevel: h.headingLevel }),
        })),
        // Dynamic mode ignores the original TOC even when one is present —
        // the model rewrites titles from heading text instead of mirroring
        // the printed TOC.
        has_original_toc: config.mode === "extract" && originalTocText !== null,
        original_toc_text:
          config.mode === "extract" ? (originalTocText ?? "") : "",
        mode: config.mode,
      },
      maxTokens: Math.max(8192, headings.length * 80),
    },
  }
}

export interface GenerateTocOptions {
  storage: Storage
  pages: PageData[]
  config: TocGenerationConfig
  llmModel: LLMModel
  /** Inputs already read for this run; generation consumes exactly these. */
  prepared?: PreparedTocGeneration
}

export async function generateToc(
  options: GenerateTocOptions,
): Promise<TocGenerationOutput> {
  const { storage, pages, config, llmModel } = options
  const { headings, request } = options.prepared ?? prepareTocGeneration(storage, pages, config)

  if (!request) {
    return {
      entries: [],
      pageCount: pages.length,
      generatedAt: new Date().toISOString(),
    }
  }

  const result = await llmModel.generateObject<{
    reasoning: string
    entries: Array<{ title: string; level: number; sectionId: string }>
  }>({
    schema: tocLLMSchema,
    prompt: config.promptName,
    context: request.context,
    maxRetries: config.maxRetries,
    maxTokens: request.maxTokens,
    log: {
      taskType: "toc-generation",
      promptName: config.promptName,
    },
  })

  // Build a lookup from sectionId to heading info for enrichment
  const headingMap = new Map(headings.map((h) => [h.sectionId, h]))

  const generatedEntries = result.object.entries
    .filter((e) => headingMap.has(e.sectionId))

  const entries: TocEntry[] = generatedEntries.map((e, i) => {
    const heading = headingMap.get(e.sectionId)!
    return {
      id: `toc_${String(i + 1).padStart(3, "0")}`,
      title: e.title,
      sectionId: e.sectionId,
      href: `${e.sectionId}.html`,
      chapterId: heading.textId,
      level: heading.headingLevel ?? Math.max(1, Math.min(6, e.level)),
    }
  })

  return {
    entries,
    pageCount: pages.length,
    generatedAt: new Date().toISOString(),
  }
}
