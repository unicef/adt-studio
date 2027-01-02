import { Liquid } from "liquidjs"
import { capturedLiquidFs, isCapturedLiquidSources, type CapturedLiquidSources } from "@adt/llm"
import { isHeadingRole, type SectionRendering } from "@adt/types"
import { validateSectionHtml } from "./validate-html.js"
import { validateTypographyHierarchy } from "./validate-typography-hierarchy.js"
import type {
  RenderConfig,
  RenderNode,
  RenderSectionInput,
} from "./web-rendering.js"

function subtreeHasImage(node: RenderNode): boolean {
  if (node.role === "image") return true
  if (!node.children) return false
  for (const child of node.children) {
    if (subtreeHasImage(child)) return true
  }
  return false
}

/** Heading level of the tag `_render_node.liquid` emits for a `heading` container led by this child. */
const TEMPLATE_ROLE_LEVELS: Record<string, number> = {
  chapter_title: 1,
  section_heading: 2,
  subheading: 3,
}
/** The template's tag when the leading child has no level of its own. */
const FALLBACK_HEADING_LEVEL = 2

/**
 * Level a child would need in a heading container, mirroring the template's
 * own role → tag rule; `null` for a child that fits any tag: a plain child, or
 * a `heading` leaf without `heading_level` (the validator accepts any level).
 */
function headingChildLevel(node: RenderNode): number | null {
  if (node.role && Object.hasOwn(TEMPLATE_ROLE_LEVELS, node.role)) {
    return TEMPLATE_ROLE_LEVELS[node.role]
  }
  if (node.heading_level !== undefined) return node.heading_level
  return null
}

/**
 * Split each `heading` container whose single tag cannot fit all of its
 * heading children (#812).
 *
 * The template renders a heading container as one `<hN>`, with N taken from
 * its first child, and every child inline in it. A title plus a subtitle
 * (or a unit title plus a lesson title) then puts the second heading inside
 * the wrong level, and the typography validator fails the page.
 *
 * Only such containers are split: consecutive children of the same level stay
 * together in one container (one tag), and a child that is not a heading is
 * lifted out to render as its own block. Containers that render correctly
 * today are returned unchanged. Leaf ids, text and order are preserved.
 */
export function splitMixedHeadingContainers(nodes: RenderNode[]): RenderNode[] {
  return nodes.flatMap(splitNode)
}

function splitNode(node: RenderNode): RenderNode[] {
  if (!node.children) return [node]
  const children = splitMixedHeadingContainers(node.children)
  if (node.structure !== "heading" || children.length === 0) {
    return [{ ...node, children }]
  }

  const tagLevel = headingChildLevel(children[0]) ?? FALLBACK_HEADING_LEVEL
  const fits = children.every((child) => {
    const level = headingChildLevel(child)
    return level === null || level === tagLevel
  })
  if (fits) return [{ ...node, children }]

  const out: RenderNode[] = []
  let part = 0
  let run: RenderNode[] = []
  let runLevel: number | null = null
  const flush = () => {
    if (run.length === 0) return
    part += 1
    out.push({ ...node, node_id: `${node.node_id}_part${part}`, children: run })
    run = []
    runLevel = null
  }
  for (const child of children) {
    const level = headingChildLevel(child)
    // A `heading` leaf without a level fits any tag, so it stays in the current
    // run. Lifted out of a container nested in a list item or table cell, it
    // would render as a <span>, outside any heading, and fail validation.
    if (level === null && child.role !== "heading") {
      flush()
      out.push(child)
      continue
    }
    if (level !== null && level !== runLevel) flush()
    run.push(child)
    if (level !== null) runLevel = level
  }
  flush()
  return out
}

/** A leaf the templates render as `<h1>`–`<h6>`: they decide by role alone. */
function isHeadingLeaf(node: RenderNode): boolean {
  return isHeadingRole(node.role)
}

/** Containers whose leaves the templates render inline inside `<p>`/`<pre>`, which cannot hold a heading. */
const PHRASING_CONTAINERS = new Set(["paragraph", "preformatted"])
/** Containers whose leaves render inline but whose element (`<li>`, `<td>`) may hold a heading. */
const FLOW_INLINE_CONTAINERS = new Set(["list_item", "table_cell", "activity_option"])

/**
 * Make heading leaves renderable as semantic `<h1>`–`<h6>` wherever sectioning
 * placed them. The templates render the leaves of paragraph-like containers
 * inline as `<span>`s, so a heading leaf nested there would fail the
 * typography-hierarchy validator:
 *
 * - `paragraph` / `preformatted` are split around their heading leaves, which
 *   are hoisted to siblings (a heading cannot live inside `<p>` or `<pre>`).
 * - `list_item` / `table_cell` / `activity_option` keep the heading in place,
 *   wrapped in an anonymous node so `_render_inline` hands it to the block
 *   partial (`<li>` and `<td>` accept headings).
 *
 * Only the template input changes; leaf ids, text and order are preserved.
 */
export function normalizeHeadingPlacement(nodes: RenderNode[]): RenderNode[] {
  return nodes.flatMap(normalizeNode)
}

function normalizeNode(node: RenderNode): RenderNode[] {
  if (!node.children) return [node]
  const children = normalizeHeadingPlacement(node.children)
  const structure = node.structure ?? ""

  if (PHRASING_CONTAINERS.has(structure) && children.some(isHeadingLeaf)) {
    const out: RenderNode[] = []
    let run: RenderNode[] = []
    const flush = () => {
      if (run.length === 0) return
      out.push({ ...node, node_id: `${node.node_id}_part${out.length + 1}`, children: run })
      run = []
    }
    for (const child of children) {
      if (isHeadingLeaf(child)) {
        flush()
        out.push(child)
      } else {
        run.push(child)
      }
    }
    flush()
    return out
  }

  if (FLOW_INLINE_CONTAINERS.has(structure)) {
    return [
      {
        ...node,
        children: children.map((child) =>
          isHeadingLeaf(child) ? { node_id: `${child.node_id}_block`, children: [child] } : child,
        ),
      },
    ]
  }

  return [{ ...node, children }]
}

/**
 * Partition top-level nodes into image-bearing vs text-only lists for
 * two-column layouts. A mixed `image_group` (image leaf + non-image
 * children — text visually overlaid on the illustration) is split one
 * level deep: image children go to `image_nodes`, non-image children go
 * to `text_nodes`. All other nodes stay intact.
 */
function partitionNodes(nodes: RenderNode[]): {
  image_nodes: RenderNode[]
  text_nodes: RenderNode[]
} {
  const image_nodes: RenderNode[] = []
  const text_nodes: RenderNode[] = []
  for (const node of nodes) {
    const children = node.children ?? []
    const imageChildren = children.filter((c) => c.role === "image")
    const nonImageChildren = children.filter((c) => c.role !== "image")
    const isMixedImageGroup =
      node.structure === "image_group" &&
      imageChildren.length > 0 &&
      nonImageChildren.length > 0
    if (isMixedImageGroup) {
      image_nodes.push(...imageChildren)
      text_nodes.push(...nonImageChildren)
    } else if (subtreeHasImage(node)) {
      image_nodes.push(node)
    } else {
      text_nodes.push(node)
    }
  }
  return { image_nodes, text_nodes }
}

export interface TemplateEngine {
  render(templateName: string, context: Record<string, unknown>): Promise<string>
}

/**
 * Create a template engine that renders Liquid templates from one or more
 * directories. Plain Liquid — no custom tags (unlike the prompt engine).
 *
 * Roots are searched in order and the first one holding the file wins, for
 * the template itself and for every partial it includes. Callers that know
 * the book pass `[<book>/templates, <global templates>]`, so a template saved
 * for one book is the one that book renders with (#1230). A root that does
 * not exist is skipped. Storyboard passes a capture of those same roots
 * (`captureStoryboardInputs`), served from the bytes read at admission.
 */
export function createTemplateEngine(templatesDir: string | readonly string[] | CapturedLiquidSources): TemplateEngine {
  // A capture is served as it was read; the engine never reaches the disk.
  const captured = isCapturedLiquidSources(templatesDir) ? templatesDir : undefined
  const roots = captured ? undefined : typeof templatesDir === "string" ? [templatesDir]
    : Array.isArray(templatesDir) && templatesDir.every((root) => typeof root === "string") ? [...(templatesDir as readonly string[])]
    : undefined
  if (!captured && !roots) throw new TypeError("Expected template root or a factory-issued capture")
  if (captured?.versioned) throw new TypeError("Template engine requires a non-versioned capture")
  const liquid = new Liquid({
    root: captured ? [...captured.roots] : roots!,
    extname: ".liquid",
    strictVariables: false,
    ...(captured ? { fs: capturedLiquidFs(captured) } : {}),
  })

  return {
    async render(
      templateName: string,
      context: Record<string, unknown>
    ): Promise<string> {
      return liquid.renderFile(templateName, context)
    },
  }
}

/**
 * Render a single section using a Liquid template.
 * Deterministic — no LLM call, no retries. If validation fails, throws.
 */
export async function renderSectionTemplate(
  input: RenderSectionInput,
  config: RenderConfig,
  templateEngine: TemplateEngine
): Promise<SectionRendering> {
  const imageUrlPrefix = `/api/books/${input.label}/images`
  const { section, context: renderContext } = input

  // Order matters: hoist nested heading leaves first, so a heading lifted into
  // a `heading` container is seen when that container is split by level.
  const nodes = splitMixedHeadingContainers(normalizeHeadingPlacement(renderContext.nodes))
  const { image_nodes, text_nodes } = partitionNodes(nodes)

  const templateContext: Record<string, unknown> = {
    section_id: section.sectionId,
    section_type: section.sectionType,
    background_color: section.backgroundColor,
    text_color: section.textColor,
    label: input.label,
    image_url_prefix: imageUrlPrefix,
    nodes,
    image_nodes,
    text_nodes,
    leaf_texts: renderContext.leaf_texts,
    image_refs: renderContext.image_refs,
    group_ids: renderContext.group_ids,
  }

  const html = await templateEngine.render(config.templateName, templateContext)

  // Validate the template output using the same validator as LLM output
  const allowedTextIds = renderContext.leaf_texts.map((t) => t.text_id)
  const allowedImageIds = renderContext.image_refs.map((i) => i.image_id)
  const expectedTexts = new Map(
    renderContext.leaf_texts.map((t) => [t.text_id, t.text])
  )

  const check = validateSectionHtml(
    html,
    allowedTextIds,
    allowedImageIds,
    imageUrlPrefix,
    {
      allowedContainerIds: renderContext.group_ids,
      expectedTexts,
      expectedSectionType: section.sectionType,
      expectedSectionId: section.sectionId,
    }
  )
  const typographyErrors = validateTypographyHierarchy(
    check.sectionHtml ?? html,
    renderContext.leaf_texts,
  )
  if (!check.valid || typographyErrors.length > 0) {
    throw new Error(
      `Template "${config.templateName}" produced invalid HTML: ${[
        ...check.errors,
        ...typographyErrors,
      ].join("; ")}`
    )
  }

  return {
    sectionId: section.sectionId,
    sectionIndex: input.sectionIndex,
    sectionType: section.sectionType,
    reasoning: "template-based rendering",
    html: check.sectionHtml ?? html,
  }
}
