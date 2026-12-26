import { parseDocument, DomUtils } from "htmlparser2"
import {
  STORYBOARD_COMPONENT_CATEGORIES,
  STORYBOARD_COMPONENT_TAG_PREFIX,
  STORYBOARD_DESIGN_LIMITS,
  StoryboardComponentDefinition,
  type StoryboardComponentBuildLLMOutput,
  type StoryboardDesign,
  type StoryboardDesignPlanLLMOutput,
} from "@adt/types"
import { serializeHtml } from "./html-serialize.js"

type DomDocument = ReturnType<typeof parseDocument>
type DomNode = DomDocument["children"][number]
type DomElement = Extract<DomNode, { attribs: Record<string, string> }>
type DomParent = DomElement | DomDocument

const TEMPLATE_TAGS = new Set(["div", "span", "aside", "header", "footer", "figure", "figcaption", "blockquote", "hr", "slot"])
const SLOT_PARENTS = new Set(["div", "aside", "header", "footer", "figure", "figcaption", "blockquote"])
const TEMPLATE_ROLES = new Set(["note", "presentation", "none", "group", "complementary"])
const UNSAFE_TAGS = new Set(["script", "iframe", "object", "embed", "style", "link", "meta", "base", "frame", "frameset", "template", "portal", "svg", "math"])
const UNSAFE_CLASS_CHARS = /["'`<>{};@\\]|url\(|\/\/|expression\(|javascript:/i
const CLASS_TOKEN = /^[A-Za-z0-9_:\-[\].\/%#(),!+*=&>~]+$/
const FONT_SIZE_CLASS = /^(?:[a-z0-9-]+:)*!?text-(?:xs|sm|base|lg|[2-9]?xl|\[(?:\d|\.|calc|clamp|min|max|var|length:))/
const BREAKPOINT_PREFIX = /(?:^|:)(?:sm|md|lg|xl|2xl|max-md|max-xl|max-2xl|min-\[[^\]]*\]|max-\[[^\]]*\]):/
const GENERATED_CONTENT_CLASS = /(?:^|:)!?(?:content-\[|\[content:)/
const CONCEALING_CLASS = /(?:^|:)!?(?:hidden|invisible|collapse|(?:not-)?sr-only|opacity-(?:0|\[0?(?:\.0*)?%?\])|\[(?:display:none|visibility:(?:hidden|collapse)|opacity:0?(?:\.0*)?%?)\])!?$/
const BACKGROUND_CLASS = /(?:^|:)!?(?:bg-|\[background(?:-[a-z]+)*:)/
const DETACHED_CLASS = /(?:^|:)!?(?:fixed|sticky|\[position:(?:fixed|sticky)\])!?$/
const DIRECTIONAL_SIDE_CLASS = /^((?:[^\s:]+:)*(?:text|float|clear)-)(?:left|right|start|end)$/
const DIRECTIONAL_MARGIN_CLASS = /^((?:[^\s:]+:)*-?m)[lrse](-.+)$/
const HOST_COMPONENT_ATTR = "data-adt-component"
const HOST_VARIANT_ATTR = "data-adt-variant"
const PART_ATTR = "data-part"

export const STORYBOARD_COMPONENT_REGISTRATION_SCRIPT = `(() => {
  const registry = globalThis.customElements
  if (!registry || typeof document === "undefined") return
  const prefix = ${JSON.stringify(STORYBOARD_COMPONENT_TAG_PREFIX)}
  const define = (root) => {
    for (const element of root.querySelectorAll("*")) {
      const name = element.localName
      if (!name.startsWith(prefix) || registry.get(name)) continue
      try { registry.define(name, class extends HTMLElement {}) } catch {}
    }
  }
  define(document)
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => define(document), { once: true })
})()`

export const STORYBOARD_COMPONENT_REGISTRATION = `<script>${STORYBOARD_COMPONENT_REGISTRATION_SCRIPT}</script>`

function isElement(node: DomNode | undefined | null): node is DomElement {
  return !!node && (node.type === "tag" || node.type === "script" || node.type === "style")
}

function isBlankText(node: DomNode): boolean {
  return node.type === "text" && (node as unknown as { data: string }).data.trim() === ""
}

export function componentTag(key: string): string {
  return `${STORYBOARD_COMPONENT_TAG_PREFIX}${key}`
}

export function isComponentTag(name: string): boolean {
  return name.startsWith(STORYBOARD_COMPONENT_TAG_PREFIX)
}

export class StoryboardCompositionError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause })
    this.name = "StoryboardCompositionError"
  }
}

function classTokens(classes: string | undefined): string[] {
  return (classes ?? "").split(/\s+/).filter(Boolean)
}

export function classListErrors(
  classes: string,
  where: string,
  maxChars: number = STORYBOARD_DESIGN_LIMITS.maxClassChars,
): string[] {
  const errors: string[] = []
  if (classes.length > maxChars) errors.push(`${where}: class list is too long (${classes.length} characters; limit ${maxChars})`)
  if (UNSAFE_CLASS_CHARS.test(classes)) errors.push(`${where}: class list contains unsafe characters or a URL`)
  for (const token of classTokens(classes)) {
    if (!CLASS_TOKEN.test(token)) errors.push(`${where}: invalid class "${token}"`)
    else if (FONT_SIZE_CLASS.test(token)) errors.push(`${where}: font-size utility "${token}" is not allowed; sizes come from the adt-* typography classes`)
    else if (BREAKPOINT_PREFIX.test(token)) errors.push(`${where}: responsive prefix in "${token}" is not allowed; use only max-lg: and max-sm:`)
    else if (GENERATED_CONTENT_CLASS.test(token)) errors.push(`${where}: generated content utility "${token}" is not allowed; text comes only from section content`)
    else if (DETACHED_CLASS.test(token)) errors.push(`${where}: "${token}" is not allowed; it detaches content from the page and covers what is under it`)
  }
  return errors
}

function concealingClassErrors(classes: string, where: string): string[] {
  return classTokens(classes)
    .filter((token) => CONCEALING_CLASS.test(token))
    .map((token) => `${where}: "${token}" hides content; only a slot-free decorative element with aria-hidden="true" may use it`)
}

export function contentClassErrors(classes: string, where: string, maxChars?: number): string[] {
  return [...classListErrors(classes, where, maxChars), ...concealingClassErrors(classes, where)]
}

function isDecorative(element: DomElement): boolean {
  return !DomUtils.findOne((child) => child.name.toLowerCase() === "slot", element.children as DomNode[]) && isAriaHidden(element)
}

function isAriaHidden(element: DomElement): boolean {
  for (let current: DomNode | DomParent | null = element; current && current.type !== "root"; current = current.parent as DomParent | null) {
    if (isElement(current as DomNode) && (current as DomElement).attribs["aria-hidden"] === "true") return true
  }
  return false
}

function depthOf(node: DomNode): number {
  let depth = 0
  for (let parent = node.parent; parent && parent.type !== "root"; parent = parent.parent) depth++
  return depth
}

export function unsafeMarkupErrors(html: string, where: string): string[] {
  const errors: string[] = []
  const doc = parseDocument(html)
  for (const element of DomUtils.findAll(() => true, doc.children)) {
    const name = element.name.toLowerCase()
    if (UNSAFE_TAGS.has(name)) errors.push(`${where}: <${name}> is not allowed`)
    for (const [attr, value] of Object.entries(element.attribs)) {
      const lower = attr.toLowerCase()
      if (lower.startsWith("on")) errors.push(`${where}: event handler attribute "${attr}" is not allowed`)
      if (lower === "style" && /url\(|expression\(|@import/i.test(value)) errors.push(`${where}: style attribute with a URL is not allowed`)
      if (["src", "href", "xlink:href", "formaction", "srcset", "action", "poster", "data"].includes(lower)) {
        const trimmed = value.trim().toLowerCase()
        if (/^[a-z][a-z0-9+.-]*:/.test(trimmed) || trimmed.startsWith("//")) errors.push(`${where}: external or executable URL in "${attr}" is not allowed`)
      }
    }
  }
  return errors
}

export function componentDefinitionErrors(definition: StoryboardComponentDefinition): string[] {
  const where = `component "${definition.key}"`
  const parsed = StoryboardComponentDefinition.safeParse(definition)
  if (!parsed.success) return parsed.error.issues.map((issue) => `${where}: ${issue.path.join(".")} ${issue.message}`)
  const errors: string[] = []
  if (definition.tag !== componentTag(definition.key)) errors.push(`${where}: tag must be ${componentTag(definition.key)}`)
  errors.push(...contentClassErrors(definition.hostClasses, `${where} host`))
  errors.push(...classTokens(definition.hostClasses)
    .filter((token) => BACKGROUND_CLASS.test(token))
    .map((token) => `${where} host: background "${token}" is not allowed on the component element; put it on the template part it belongs to`))

  const slotNames = new Set<string>()
  for (const slot of definition.slots) {
    if (slotNames.has(slot.name)) errors.push(`${where}: duplicate slot "${slot.name}"`)
    slotNames.add(slot.name)
  }

  const doc = parseDocument(definition.template)
  const elements = DomUtils.findAll(() => true, doc.children)
  if (elements.length === 0) errors.push(`${where}: template has no elements`)
  if (elements.length > STORYBOARD_DESIGN_LIMITS.maxTemplateElements) errors.push(`${where}: template has too many elements`)
  const parts = new Set<string>()
  const decorativeParts = new Set<string>()
  const placedSlots = new Map<string, number>()

  const walk = (nodes: DomNode[]): void => {
    for (const node of nodes) {
      if (node.type === "text") {
        if (!isBlankText(node)) errors.push(`${where}: template text is not allowed; text comes only from section content`)
        continue
      }
      if (!isElement(node)) {
        errors.push(`${where}: template may contain only elements`)
        continue
      }
      const name = node.name.toLowerCase()
      if (depthOf(node) >= STORYBOARD_DESIGN_LIMITS.maxTemplateDepth) errors.push(`${where}: template nesting is too deep`)
      if (isComponentTag(name)) {
        errors.push(`${where}: templates cannot contain components (<${name}>)`)
        continue
      }
      if (!TEMPLATE_TAGS.has(name)) {
        errors.push(`${where}: <${name}> is not allowed in templates`)
        continue
      }
      if (name === "slot") {
        const slotName = node.attribs.name
        for (const attr of Object.keys(node.attribs)) if (attr !== "name") errors.push(`${where}: slot attribute "${attr}" is not allowed`)
        if (!slotName || !slotNames.has(slotName)) errors.push(`${where}: slot "${slotName ?? ""}" is not declared`)
        else placedSlots.set(slotName, (placedSlots.get(slotName) ?? 0) + 1)
        if (node.children.some((child) => !isBlankText(child))) errors.push(`${where}: slot "${slotName}" must be empty`)
        if (isAriaHidden(node)) errors.push(`${where}: slot "${slotName}" cannot be placed inside an aria-hidden element`)
        const parent = node.parent
        if (parent && parent.type !== "root" && !SLOT_PARENTS.has((parent as DomElement).name.toLowerCase())) {
          errors.push(`${where}: slot "${slotName}" cannot be placed inside <${(parent as DomElement).name}>`)
        }
        continue
      }
      for (const [attr, value] of Object.entries(node.attribs)) {
        if (attr === "class") errors.push(...(isDecorative(node) ? classListErrors : contentClassErrors)(value, `${where} <${name}>`))
        else if (attr === PART_ATTR) {
          if (!/^[a-z][a-z0-9-]*$/.test(value)) errors.push(`${where}: invalid part name "${value}"`)
          else if (parts.has(value)) errors.push(`${where}: duplicate part "${value}"`)
          parts.add(value)
          if (isDecorative(node)) decorativeParts.add(value)
        } else if (attr === "aria-hidden") {
          if (value !== "true") errors.push(`${where}: aria-hidden must be "true"`)
        } else if (attr === "role") {
          if (!TEMPLATE_ROLES.has(value)) errors.push(`${where}: role "${value}" is not allowed`)
        } else errors.push(`${where}: attribute "${attr}" is not allowed in templates`)
      }
      if (name === "hr" && node.children.length > 0) errors.push(`${where}: <hr> must be empty`)
      walk(node.children as DomNode[])
    }
  }
  walk(doc.children as DomNode[])

  for (const slot of definition.slots) {
    const count = placedSlots.get(slot.name) ?? 0
    if (count !== 1) errors.push(`${where}: slot "${slot.name}" must appear exactly once in the template (found ${count})`)
  }
  const declaredOrder = definition.slots.map((slot) => slot.name)
  const templateOrder = elements
    .filter((element) => element.name.toLowerCase() === "slot" && slotNames.has(element.attribs.name))
    .map((element) => element.attribs.name)
  if (declaredOrder.every((name) => placedSlots.get(name) === 1) && templateOrder.join("\u0000") !== declaredOrder.join("\u0000")) {
    errors.push(`${where}: slots must appear in the template in their declared order (${declaredOrder.join(", ")})`)
  }

  const variantNames = new Set<string>()
  for (const variant of definition.variants) {
    if (variantNames.has(variant.name)) errors.push(`${where}: duplicate variant "${variant.name}"`)
    variantNames.add(variant.name)
    for (const part of variant.parts) {
      if (!parts.has(part.part)) errors.push(`${where}: variant "${variant.name}" targets unknown part "${part.part}"`)
      errors.push(...(decorativeParts.has(part.part) ? classListErrors : contentClassErrors)(part.classes, `${where} variant "${variant.name}"`))
    }
  }

  errors.push(...unsafeMarkupErrors(definition.example, `${where} example`))
  if (errors.length === 0) {
    const example = expandStoryboardComponents(definition.example, [definition])
    errors.push(...example.errors.map((error) => `${where} example: ${error}`))
    if (example.errors.length === 0 && !example.used.some((use) => use.key === definition.key)) {
      errors.push(`${where} example: must contain one <${definition.tag}> invocation written as a page would write it`)
    }
  }
  return errors
}

export function componentLibraryErrors(components: StoryboardComponentDefinition[]): string[] {
  const errors: string[] = []
  if (components.length > STORYBOARD_DESIGN_LIMITS.maxComponents) errors.push(`at most ${STORYBOARD_DESIGN_LIMITS.maxComponents} components are allowed`)
  const keys = new Set<string>()
  for (const component of components) {
    if (keys.has(component.key)) errors.push(`duplicate component "${component.key}"`)
    keys.add(component.key)
    errors.push(...componentDefinitionErrors(component))
  }
  return errors
}

export type PlannedComponent = Pick<StoryboardComponentDefinition, "key" | "category" | "description" | "sectionTypes" | "roles" | "slots">

export function plannedComponentsFromLLMOutput(output: StoryboardDesignPlanLLMOutput): PlannedComponent[] {
  return output.components.map((component) => ({
    key: component.key.trim(),
    category: component.category.trim() as PlannedComponent["category"],
    description: component.description.trim(),
    sectionTypes: [...new Set(component.section_types.map((type) => type.trim()).filter(Boolean))],
    roles: [...new Set(component.roles.map((role) => role.trim()).filter(Boolean))],
    slots: component.slots.map((slot) => ({ name: slot.name.trim(), description: slot.description.trim(), required: slot.required })),
  }))
}

function patternRefErrors(values: string[], field: string, where: string): string[] {
  const errors: string[] = []
  const { maxPatternRefs, maxPatternRefChars } = STORYBOARD_DESIGN_LIMITS
  if (values.length > maxPatternRefs) errors.push(`${where}: ${field} has ${values.length} entries; at most ${maxPatternRefs} are allowed`)
  if (values.some((value) => value.length > maxPatternRefChars)) errors.push(`${where}: each ${field} entry must be at most ${maxPatternRefChars} characters`)
  return errors
}

export function componentPlanErrors(planned: PlannedComponent[]): string[] {
  const errors: string[] = []
  const { maxDescriptionChars, maxPartDescriptionChars } = STORYBOARD_DESIGN_LIMITS
  if (planned.length > STORYBOARD_DESIGN_LIMITS.maxComponents) errors.push(`at most ${STORYBOARD_DESIGN_LIMITS.maxComponents} components are allowed`)
  const keys = new Set<string>()
  const perCategory = new Map<string, number>()
  for (const component of planned) {
    const where = `component "${component.key}"`
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(component.key) || component.key.length > 32) errors.push(`${where}: key must be lowercase kebab-case (at most 32 characters)`)
    if (keys.has(component.key)) errors.push(`duplicate component "${component.key}"`)
    keys.add(component.key)
    if (!(STORYBOARD_COMPONENT_CATEGORIES as readonly string[]).includes(component.category)) {
      errors.push(`${where}: category must be one of ${STORYBOARD_COMPONENT_CATEGORIES.join(", ")}`)
    }
    perCategory.set(component.category, (perCategory.get(component.category) ?? 0) + 1)
    if (component.description.length > maxDescriptionChars) {
      errors.push(`${where}: description is too long (${component.description.length} characters; limit ${maxDescriptionChars})`)
    }
    errors.push(...patternRefErrors(component.sectionTypes, "section_types", where))
    errors.push(...patternRefErrors(component.roles, "roles", where))
    if (component.slots.length === 0 || component.slots.length > STORYBOARD_DESIGN_LIMITS.maxSlots) errors.push(`${where}: needs between 1 and ${STORYBOARD_DESIGN_LIMITS.maxSlots} slots`)
    const slotNames = new Set<string>()
    for (const slot of component.slots) {
      if (!/^[a-z][a-z0-9-]*$/.test(slot.name) || slot.name.length > 32) errors.push(`${where}: invalid slot name "${slot.name}" (lowercase kebab-case, at most 32 characters)`)
      if (slotNames.has(slot.name)) errors.push(`${where}: duplicate slot "${slot.name}"`)
      slotNames.add(slot.name)
      if (slot.description.length > maxPartDescriptionChars) {
        errors.push(`${where}: slot "${slot.name}" description is too long (${slot.description.length} characters; limit ${maxPartDescriptionChars})`)
      }
    }
  }
  for (const [category, count] of perCategory) {
    if (count > STORYBOARD_DESIGN_LIMITS.maxComponentsPerCategory) errors.push(`category "${category}" has ${count} components; at most ${STORYBOARD_DESIGN_LIMITS.maxComponentsPerCategory} are allowed`)
  }
  return errors
}

export function componentFromBuild(
  planned: PlannedComponent,
  built: StoryboardComponentBuildLLMOutput["components"][number],
): StoryboardComponentDefinition {
  return {
    ...planned,
    tag: componentTag(planned.key),
    hostClasses: built.host_classes.trim(),
    template: built.template.trim(),
    variants: built.variants.map((variant) => ({
      name: variant.name.trim(),
      description: variant.description.trim(),
      parts: variant.parts.map((part) => ({ part: part.part.trim(), classes: part.classes.trim() })),
    })),
    example: built.example.trim(),
  }
}

export interface ComponentUse {
  key: string
  variant?: string
}

export interface ComponentExpansionResult {
  html: string
  errors: string[]
  used: ComponentUse[]
}

function dataIdOrder(nodes: DomNode[]): string[] {
  return DomUtils.findAll((element) => element.attribs["data-id"] !== undefined, nodes).map((element) => element.attribs["data-id"])
}

function enclosingHostTag(node: DomNode): string | undefined {
  for (let parent = node.parent; parent && parent.type !== "root"; parent = parent.parent) {
    const name = (parent as DomElement).name.toLowerCase()
    if (isComponentTag(name)) return name
  }
  return undefined
}

function mergeClasses(...lists: Array<string | undefined>): string {
  return [...new Set(lists.flatMap(classTokens))].join(" ")
}

function variantTemplate(
  definition: StoryboardComponentDefinition,
  variant: StoryboardComponentDefinition["variants"][number] | undefined,
): DomDocument {
  const template = parseDocument(definition.template)
  for (const part of variant?.parts ?? []) {
    const target = DomUtils.findOne((element) => element.attribs[PART_ATTR] === part.part, template.children)
    if (target) target.attribs.class = mergeClasses(target.attribs.class, part.classes)
  }
  return template
}

function setChildren(parent: DomParent, children: DomNode[]): void {
  for (const child of [...parent.children] as DomNode[]) DomUtils.removeElement(child)
  for (const child of children) DomUtils.appendChild(parent as DomElement, child)
}

function expandHost(host: DomElement, definition: StoryboardComponentDefinition, errors: string[]): ComponentUse | null {
  const tag = host.name.toLowerCase()
  for (const attr of Object.keys(host.attribs)) {
    if (!["variant", "class", "slot"].includes(attr)) errors.push(`<${tag}>: attribute "${attr}" is not allowed`)
  }
  if (host.attribs.class) errors.push(...contentClassErrors(host.attribs.class, `<${tag}>`))
  const variantName = host.attribs.variant
  const variant = variantName === undefined ? undefined : definition.variants.find((candidate) => candidate.name === variantName)
  if (variantName !== undefined && !variant) errors.push(`<${tag}>: unknown variant "${variantName}"`)

  const declared = new Map(definition.slots.map((slot) => [slot.name, slot]))
  const assigned = new Map<string, DomNode[]>()
  let previousSlot: string | undefined
  let gap: DomNode | undefined
  for (const child of [...host.children] as DomNode[]) {
    if (child.type === "comment") continue
    if (child.type === "text") {
      if (!isBlankText(child)) errors.push(`<${tag}>: text must be inside an element with a slot attribute`)
      else gap = child
      continue
    }
    if (!isElement(child)) continue
    const slotName = child.attribs.slot
    if (!slotName) {
      errors.push(`<${tag}>: child <${child.name}> has no slot attribute`)
      continue
    }
    if (!declared.has(slotName)) {
      errors.push(`<${tag}>: unknown slot "${slotName}"`)
      continue
    }
    const separator = gap && previousSlot === slotName ? [gap] : []
    assigned.set(slotName, [...(assigned.get(slotName) ?? []), ...separator, child])
    previousSlot = slotName
    gap = undefined
  }
  for (const slot of definition.slots) {
    if (slot.required && !assigned.has(slot.name)) errors.push(`<${tag}>: required slot "${slot.name}" is empty`)
  }
  if (errors.length > 0) return null

  const before = dataIdOrder(host.children as DomNode[])
  const template = variantTemplate(definition, variant)
  for (const slotElement of DomUtils.findAll((element) => element.name.toLowerCase() === "slot", template.children)) {
    const slotted = assigned.get(slotElement.attribs.name) ?? []
    for (const node of slotted) {
      if (isElement(node)) delete node.attribs.slot
      DomUtils.prepend(slotElement, node)
    }
    DomUtils.removeElement(slotElement)
  }
  setChildren(host, [...template.children] as DomNode[])

  const after = dataIdOrder(host.children as DomNode[])
  if (before.join("\u0000") !== after.join("\u0000")) {
    errors.push(`<${tag}>: slots must be filled in the order they appear in the component (content order changed)`)
    return null
  }

  host.attribs = {
    [HOST_COMPONENT_ATTR]: definition.key,
    ...(variant && { [HOST_VARIANT_ATTR]: variant.name }),
    class: mergeClasses(definition.hostClasses, host.attribs.class),
  }
  return { key: definition.key, ...(variant && { variant: variant.name }) }
}

export function expandStoryboardComponents(
  html: string,
  components: StoryboardComponentDefinition[],
): ComponentExpansionResult {
  const doc = parseDocument(html)
  const byTag = new Map(components.map((component) => [component.tag, component]))
  const hosts = DomUtils.findAll(
    (element) => isComponentTag(element.name.toLowerCase()) && element.attribs[HOST_COMPONENT_ATTR] === undefined,
    doc.children,
  )
  if (hosts.length === 0) return { html, errors: [], used: [] }
  const errors: string[] = []
  if (hosts.length > STORYBOARD_DESIGN_LIMITS.maxExpansionsPerSection) {
    return { html, errors: [`too many component instances (${hosts.length}; limit ${STORYBOARD_DESIGN_LIMITS.maxExpansionsPerSection})`], used: [] }
  }
  const used: ComponentUse[] = []
  for (const host of [...hosts].reverse()) {
    const tag = host.name.toLowerCase()
    const definition = byTag.get(tag)
    if (!definition) {
      errors.push(`<${tag}> is not a component of this book's design`)
      continue
    }
    const outer = enclosingHostTag(host)
    if (outer) {
      errors.push(`<${tag}>: a component cannot be placed inside another component (<${outer}>); write one of them as ordinary HTML`)
      continue
    }
    const hostErrors: string[] = []
    const use = expandHost(host, definition, hostErrors)
    errors.push(...hostErrors)
    if (use) used.unshift(use)
  }
  if (errors.length > 0) return { html, errors, used: [] }
  const expanded = serializeHtml(doc.children as Parameters<typeof serializeHtml>[0])
  if (expanded.length > STORYBOARD_DESIGN_LIMITS.maxExpandedChars) {
    return { html, errors: ["expanded component output is too large"], used: [] }
  }
  return { html: expanded, errors: [], used }
}

export function preExpandedHostErrors(html: string): string[] {
  return DomUtils.findAll(
    (element) => isComponentTag(element.name.toLowerCase())
      && (element.attribs[HOST_COMPONENT_ATTR] !== undefined || element.attribs[HOST_VARIANT_ATTR] !== undefined),
    parseDocument(html).children,
  ).map((element) => `<${element.name.toLowerCase()}>: write the component element without ${HOST_COMPONENT_ATTR} or ${HOST_VARIANT_ATTR} and without its inner structure; choose a variant with the variant attribute and the implementation is inserted automatically`)
}

function directionFolded(token: string): string {
  return token.replace(DIRECTIONAL_SIDE_CLASS, "$1?").replace(DIRECTIONAL_MARGIN_CLASS, "$1?$2")
}

function foldedClassSet(classes: string | undefined): Set<string> {
  return new Set(classTokens(classes).map(directionFolded))
}

function sameClasses(expected: string | undefined, actual: string | undefined): boolean {
  const want = foldedClassSet(expected)
  const have = foldedClassSet(actual)
  return want.size === have.size && [...want].every((token) => have.has(token))
}

function structuralNodes(nodes: DomNode[]): DomNode[] {
  return nodes.filter((node) => node.type !== "comment" && !isBlankText(node))
}

function sameTemplateElement(expected: DomElement, actual: DomElement): boolean {
  if (expected.name.toLowerCase() !== actual.name.toLowerCase()) return false
  for (const attr of new Set([...Object.keys(expected.attribs), ...Object.keys(actual.attribs)])) {
    if (attr === "class") {
      if (!sameClasses(expected.attribs.class, actual.attribs.class)) return false
    } else if (expected.attribs[attr] !== actual.attribs[attr]) return false
  }
  return skeletonMatches(expected.children as DomNode[], actual.children as DomNode[])
}

function skeletonMatches(templateNodes: DomNode[], hostNodes: DomNode[]): boolean {
  const expected = structuralNodes(templateNodes)
  const actual = structuralNodes(hostNodes)
  const width = actual.length + 1
  const known = new Map<number, boolean>()
  const matchesFrom = (templateIndex: number, hostIndex: number): boolean => {
    if (templateIndex === expected.length) return hostIndex === actual.length
    const key = templateIndex * width + hostIndex
    const cached = known.get(key)
    if (cached !== undefined) return cached
    const node = expected[templateIndex]
    let result = false
    if (isElement(node) && node.name.toLowerCase() === "slot") {
      for (let end = hostIndex; end <= actual.length && !result; end++) result = matchesFrom(templateIndex + 1, end)
    } else {
      const candidate = actual[hostIndex]
      result = isElement(node) && isElement(candidate) && sameTemplateElement(node, candidate) && matchesFrom(templateIndex + 1, hostIndex + 1)
    }
    known.set(key, result)
    return result
  }
  return matchesFrom(0, 0)
}

export function expandedHostErrors(html: string, components: StoryboardComponentDefinition[]): string[] {
  const byTag = new Map(components.map((component) => [component.tag, component]))
  const errors: string[] = []
  for (const host of DomUtils.findAll((element) => isComponentTag(element.name.toLowerCase()), parseDocument(html).children)) {
    const tag = host.name.toLowerCase()
    const key = host.attribs[HOST_COMPONENT_ATTR]
    if (key === undefined) {
      errors.push(`<${tag}>: components are already expanded in this HTML; do not write new component elements`)
      continue
    }
    const definition = byTag.get(tag)
    if (!definition || definition.key !== key) {
      errors.push(`<${tag} ${HOST_COMPONENT_ATTR}="${key}"> is not a component of this book's design`)
      continue
    }
    for (const attr of Object.keys(host.attribs)) {
      if (![HOST_COMPONENT_ATTR, HOST_VARIANT_ATTR, "class"].includes(attr)) errors.push(`<${tag}>: attribute "${attr}" is not allowed`)
    }
    const variantName = host.attribs[HOST_VARIANT_ATTR]
    const variant = variantName === undefined ? undefined : definition.variants.find((candidate) => candidate.name === variantName)
    if (variantName !== undefined && !variant) {
      errors.push(`<${tag}>: unknown variant "${variantName}"; keep the variant it was generated with`)
      continue
    }
    const own = foldedClassSet(definition.hostClasses)
    const present = foldedClassSet(host.attribs.class)
    if (![...own].every((token) => present.has(token))) {
      errors.push(`<${tag}>: keep the component's own classes on its element (${definition.hostClasses}); only extra layout classes may be added`)
    }
    const added = classTokens(host.attribs.class).filter((token) => !own.has(directionFolded(token)))
    errors.push(...contentClassErrors(added.join(" "), `<${tag}>`))
    if (!skeletonMatches(variantTemplate(definition, variant).children as DomNode[], host.children as DomNode[])) {
      errors.push(`<${tag}>: the expanded structure of component "${key}" was changed; keep its wrapper elements, their order, attributes and classes exactly as they were and change only the content inside its slots`)
    }
  }
  return errors
}

export function unavailableComponentErrors(html: string): string[] {
  const tags = DomUtils.findAll((element) => isComponentTag(element.name.toLowerCase()), parseDocument(html).children)
    .map((element) => element.name.toLowerCase())
  return [...new Set(tags)].map((tag) => `<${tag}>: reusable components are not available for this section; replace it with ordinary HTML elements that carry the same content and data-ids`)
}

export function renderedComponentUsage(html: string): ComponentUse[] {
  const doc = parseDocument(html)
  return DomUtils.findAll(
    (element) => isComponentTag(element.name.toLowerCase()) && element.attribs[HOST_COMPONENT_ATTR] !== undefined,
    doc.children,
  ).map((element) => ({
    key: element.attribs[HOST_COMPONENT_ATTR],
    ...(element.attribs[HOST_VARIANT_ATTR] !== undefined && { variant: element.attribs[HOST_VARIANT_ATTR] }),
  }))
}

export function projectStoryboardComponents(html: string): string {
  return html
    .replaceAll(STORYBOARD_COMPONENT_REGISTRATION, "")
    .replace(/<(\/?)adt-c-[a-z0-9-]+(?=[\s>/])/gi, "<$1div")
}

export function storyboardComponentTags(html: string): string[] {
  const tags = new Set<string>()
  for (const match of html.matchAll(/<(adt-c-[a-z0-9-]+)[\s>/]/gi)) tags.add(match[1].toLowerCase())
  return [...tags].sort()
}

export interface ComponentPromptEntry {
  tag: string
  description: string
  slots: Array<{ name: string; description: string; required: boolean }>
  variants: Array<{ name: string; description: string }>
  example: string
}

export function selectComponentCandidates(
  design: Pick<StoryboardDesign, "components">,
  sectionType: string,
  roles: Iterable<string>,
  limit: number = STORYBOARD_DESIGN_LIMITS.maxCandidatesPerSection,
): StoryboardComponentDefinition[] {
  const roleSet = new Set(roles)
  return design.components
    .map((component, index) => ({
      component,
      index,
      matchesType: component.sectionTypes.includes(sectionType),
      matchingRoles: new Set(component.roles.filter((role) => roleSet.has(role))).size,
    }))
    .filter((entry) => entry.matchesType || entry.matchingRoles > 0)
    .sort((a, b) => Number(b.matchesType) - Number(a.matchesType) || b.matchingRoles - a.matchingRoles || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map((entry) => entry.component)
}

export function componentPromptEntries(components: StoryboardComponentDefinition[]): ComponentPromptEntry[] {
  return components.map((component) => ({
    tag: component.tag,
    description: component.description,
    slots: component.slots.map(({ name, description, required }) => ({ name, description, required })),
    variants: component.variants.map(({ name, description }) => ({ name, description })),
    example: component.example,
  }))
}
