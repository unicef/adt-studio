import { serializeHtml } from "../html-serialize.js"
import { DomUtils, parseDocument } from "htmlparser2"

import { supportsEditableActivity } from "../extract-editable-activity.js"
import { validateActivityStructureChecks } from "../validate-activity-structure.js"

export const ACTIVITY_CLASSIFICATION_GUIDE = [
  { type: "activity_quiz", description: "A generated comprehension quiz page." },
  { type: "activity_multiple_choice", description: "Choose exactly one answer from several options." },
  { type: "activity_multi_select", description: "Choose more than one correct answer." },
  { type: "activity_true_false", description: "Decide whether a statement is true or false." },
  { type: "activity_fill_in_the_blank", description: "Enter a missing word or short phrase." },
  { type: "activity_fill_in_a_table", description: "Complete missing cells in a table." },
  { type: "activity_open_ended_answer", description: "Write a free-form response." },
  { type: "activity_underline_text", description: "Select or underline part of a text." },
  { type: "activity_matching", description: "Pair related items from two groups." },
  { type: "activity_sorting", description: "Group items into categories." },
  { type: "activity_ordering", description: "Arrange all items into one correct sequence." },
  { type: "activity_other", description: "A supported Studio activity that fits none of the specific types." },
] as const

export const KNOWN_ACTIVITY_SECTION_TYPES = ACTIVITY_CLASSIFICATION_GUIDE
  .map(({ type }) => type)

export type ImportedActivitySignal =
  | "interactive-control"
  | "activity-data"
  | "draggable-content"
  | "custom-registration"

/** The kinds of control a learner can use, as the import review names them. */
export type ImportedActivityControlKind =
  | "text-field"
  | "text-area"
  | "button"
  | "checkbox"
  | "radio"
  | "select"
  | "draggable"

export interface ImportedActivityControl {
  kind: ImportedActivityControlKind
  count: number
}

export interface ImportedActivityInspection {
  sectionId: string
  sectionType: string | null
  isActivity: boolean
  isKnownType: boolean
  isCustomType: boolean
  isQuiz: boolean
  explicitNonActivity: boolean
  supportsStudioEditing: boolean
  signals: ImportedActivitySignal[]
  validationErrors: string[]
  /** The rule id behind each entry of `validationErrors`, in the same order. */
  failedChecks: string[]
  textPreview: string
  /** Which controls the section holds, so the review can say "a text field"
   * instead of "interactive controls", and suggest types that fit. */
  controls: ImportedActivityControl[]
  /** The section's first heading, a name people recognize in place of a file. */
  heading: string | null
}

function controlKind(name: string, attributes: Record<string, string>): ImportedActivityControlKind | null {
  if (name === "textarea") return "text-area"
  if (name === "select") return "select"
  if (name === "button") return "button"
  if (name !== "input") return null
  const type = (attributes.type ?? "text").toLowerCase()
  if (type === "hidden") return null
  if (type === "checkbox") return "checkbox"
  if (type === "radio") return "radio"
  if (["button", "submit", "reset", "image"].includes(type)) return "button"
  return "text-field"
}

function textWithoutExecutableContent(node: any): string { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (node?.type === "script" || node?.name === "script" || node?.name === "style") return ""
  if (node?.type === "text") return typeof node.data === "string" ? node.data : ""
  return (node?.children ?? []).map(textWithoutExecutableContent).join(" ")
}

/** Inspect imported HTML without executing it. Explicit `activity_*` section
 * markers are authoritative; interactive signals are only review candidates. */
export function inspectImportedActivity(
  html: string,
  expectedSectionId: string,
  options: { allowSectionDataId?: boolean } = {},
): ImportedActivityInspection {
  const doc = parseDocument(html)
  const sections = DomUtils.findAll(
    (element) => element.type === "tag" && element.name === "section",
    doc.children,
  )
  const section = sections.find((element) => (
    element.attribs?.["data-section-id"] === expectedSectionId
    || (options.allowSectionDataId === true && element.attribs?.["data-id"] === expectedSectionId)
  )) ?? null
  const sectionType = section?.attribs?.["data-section-type"]?.trim() || null
  const isActivity = Boolean(sectionType?.startsWith("activity_"))
  const isKnownType = Boolean(
    sectionType && (KNOWN_ACTIVITY_SECTION_TYPES as readonly string[]).includes(sectionType),
  )
  const isCustomType = Boolean(sectionType?.startsWith("activity_custom_"))
  const explicitNonActivity = section?.attribs?.["data-adt-non-activity"]
    ?.trim()
    .toLowerCase() === "true"
  const signals = new Set<ImportedActivitySignal>()
  const controlCounts = new Map<ImportedActivityControlKind, number>()
  let heading: string | null = null

  if (section) {
    const descendants = DomUtils.findAll(
      (element) => element.type === "tag" || element.type === "script",
      section.children ?? [],
    )
    for (const element of descendants) {
      const name = element.name?.toLowerCase()
      const attributes = element.attribs ?? {}
      const kind = name ? controlKind(name, attributes) : null
      if (kind) {
        signals.add("interactive-control")
        controlCounts.set(kind, (controlCounts.get(kind) ?? 0) + 1)
      }
      if (heading === null && name && /^h[1-6]$/.test(name)) {
        heading = textWithoutExecutableContent(element).replace(/\s+/g, " ").trim().slice(0, 120) || null
      }
      if (Object.keys(attributes).some((attribute) => attribute.startsWith("data-activity-"))) {
        signals.add("activity-data")
      }
      if (attributes.draggable === "true" || attributes["aria-grabbed"] !== undefined) {
        signals.add("draggable-content")
        controlCounts.set("draggable", (controlCounts.get("draggable") ?? 0) + 1)
      }
      if (
        (element.type === "script" || name === "script")
        && DomUtils.textContent(element).includes("adtRegisterCustomActivity")
      ) {
        signals.add("custom-registration")
      }
    }
  }

  const failures = section && isActivity && sectionType
    ? validateActivityStructureChecks(section, sectionType)
    : []
  return {
    sectionId: expectedSectionId,
    sectionType,
    isActivity,
    isKnownType,
    isCustomType,
    isQuiz: sectionType === "activity_quiz",
    explicitNonActivity,
    supportsStudioEditing: Boolean(
      sectionType && (sectionType === "activity_quiz" || supportsEditableActivity(sectionType)),
    ),
    signals: [...signals],
    validationErrors: failures.map((failure) => failure.message),
    // The rule id of each message, in the same order (#1155).
    failedChecks: failures.map((failure) => failure.check),
    textPreview: section
      ? textWithoutExecutableContent(section).replace(/\s+/g, " ").trim().slice(0, 240)
      : "",
    controls: [...controlCounts].map(([kind, count]) => ({ kind, count })),
    heading,
  }
}

function matchingSection(document: ReturnType<typeof parseDocument>, sectionId: string) {
  return DomUtils.findAll(
    (element) => element.type === "tag" && element.name === "section",
    document.children,
  ).find((element) => (
    element.attribs?.["data-section-id"] === sectionId
    || element.attribs?.["data-id"] === sectionId
  )) ?? null
}

/** Restore only the documented custom-activity registration scripts after
 * Studio has packaged its sanitized storyboard. Imported scripts are never
 * executed by the editor itself. */
export function restoreImportedCustomActivityScripts(
  generatedHtml: string,
  sourceHtml: string,
  sectionId: string,
): string {
  const generatedDocument = parseDocument(generatedHtml)
  const sourceDocument = parseDocument(sourceHtml)
  const generatedSection = matchingSection(generatedDocument, sectionId)
  const sourceSection = matchingSection(sourceDocument, sectionId)
  if (
    !generatedSection
    || !sourceSection
    || !generatedSection.attribs?.["data-section-type"]?.startsWith("activity_custom_")
  ) {
    return generatedHtml
  }

  const sourceScripts = DomUtils.findAll(
    (element) => element.type === "script" && !element.attribs?.src
      && DomUtils.textContent(element).includes("adtRegisterCustomActivity"),
    sourceSection.children ?? [],
  )
  if (sourceScripts.length === 0) return generatedHtml
  const generatedScripts = DomUtils.findAll(
    (element) => element.type === "script",
    generatedSection.children ?? [],
  )
  // The section already registers its activity (an edit in Studio, or an
  // earlier restore): adding the archive's registration would run both.
  if (generatedScripts.some((element) => DomUtils.textContent(element).includes("adtRegisterCustomActivity"))) {
    return generatedHtml
  }

  for (const sourceScript of sourceScripts) {
    const cloned = parseDocument(serializeHtml(sourceScript)).children[0]
    if (cloned) DomUtils.appendChild(generatedSection, cloned)
  }
  return serializeHtml(generatedDocument)
}
