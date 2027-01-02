import { serializeHtml } from "./html-serialize.js"
import { parseDocument, DomUtils } from "htmlparser2"
import { stripXmlInvalid } from "./html-escape.js"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function hasClass(node: any, className: string): boolean {
  return (node.attribs?.class ?? "").split(/\s+/).includes(className)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function addClass(node: any, className: string): void {
  const classes = new Set((node.attribs?.class ?? "").split(/\s+/).filter(Boolean))
  classes.add(className)
  node.attribs = node.attribs ?? {}
  node.attribs.class = Array.from(classes).join(" ")
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ensureButtonRole(node: any): void {
  const role = node.attribs?.role?.trim().toLowerCase()
  if (!role || role === "region") {
    node.attribs = node.attribs ?? {}
    node.attribs.role = "button"
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function appendSrOnlyText(parent: any, text: string): void {
  const fragment = parseDocument(`<span class="sr-only" data-generated-a11y-label="true">${escapeHtml(text)}</span>`)
  const span = DomUtils.findOne(
    (el) => el.type === "tag" && el.name === "span",
    fragment.children,
    true,
  )
  if (!span) return
  span.parent = parent
  parent.children = parent.children ?? []
  parent.children.push(span)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function findReadableText(node: any): string {
  return DomUtils.textContent(node).replace(/\s+/g, " ").trim()
}

function inferTrueFalseLabel(value: string | undefined): string | null {
  const normalized = value?.trim().toLowerCase()
  if (normalized === "true") return "True"
  if (normalized === "false") return "False"
  if (normalized === "yes") return "Yes"
  if (normalized === "no") return "No"
  return null
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeMatchingSection(section: any): void {
  const interactiveNodes = DomUtils.findAll(
    (el) => el.type === "tag" && el.name === "div" && (hasClass(el, "activity-item") || hasClass(el, "dropzone")),
    section.children ?? [],
  )
  for (const node of interactiveNodes) {
    ensureButtonRole(node)
  }

  const dropzoneSlots = DomUtils.findAll(
    (el) => el.type === "tag" && el.name === "div" && typeof el.attribs?.id === "string" && el.attribs.id.startsWith("dropzone-"),
    section.children ?? [],
  )
  for (const slot of dropzoneSlots) {
    const role = slot.attribs?.role?.trim().toLowerCase()
    if (role === "region") {
      delete slot.attribs.role
    }
    addClass(slot, "dropzone-slot")
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeTrueFalseSection(section: any): void {
  const labels = DomUtils.findAll(
    (el) => el.type === "tag" && el.name === "label",
    section.children ?? [],
  )

  for (const label of labels) {
    const radio = DomUtils.findOne(
      (el) => el.type === "tag" && el.name === "input" && el.attribs?.type === "radio",
      label.children ?? [],
      true,
    )
    if (!radio) continue

    const explicitLabel = radio.attribs?.["aria-label"]?.trim()
    if (explicitLabel) {
      delete radio.attribs["aria-label"]
    }

    const existingText = findReadableText(label)
    if (existingText.length > 0) {
      continue
    }

    const fallbackLabel = explicitLabel || inferTrueFalseLabel(radio.attribs?.value)
    if (!fallbackLabel) {
      continue
    }

    const visualContainer = DomUtils.findOne(
      (el) => el.type === "tag" && (el.name === "div" || el.name === "span") && !hasClass(el, "validation-mark"),
      label.children ?? [],
      true,
    )

    appendSrOnlyText(visualContainer ?? label, fallbackLabel)
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isTableCell(node: any, tagName: string): boolean {
  return node?.type === "tag" && node.name === tagName
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function hasAssociatedLabel(control: any, section: any): boolean {
  const id = control.attribs?.id
  if (typeof id === "string" && id.length > 0) {
    const label = DomUtils.findOne(
      (el) => el.type === "tag" && el.name === "label" && el.attribs?.for === id,
      section.children ?? [],
      true,
    )
    if (label) return true
  }

  let current = control.parent
  while (current) {
    if (current.type === "tag" && current.name === "label") {
      return true
    }
    current = current.parent
  }

  return false
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ensureFillInTableLabels(section: any): void {
  const controls = DomUtils.findAll(
    (el) => el.type === "tag" && (el.name === "input" || el.name === "textarea" || el.name === "select"),
    section.children ?? [],
  )

  let unlabeledIndex = 0
  for (const control of controls) {
    if (control.name === "input") {
      const inputType = (control.attribs?.type ?? "text").toLowerCase()
      if (["hidden", "submit", "button", "image", "reset"].includes(inputType)) {
        continue
      }
    }

    const ariaLabel = control.attribs?.["aria-label"]?.trim()
    const ariaLabelledby = control.attribs?.["aria-labelledby"]?.trim()
    const title = control.attribs?.title?.trim()
    if (ariaLabel || ariaLabelledby || title || hasAssociatedLabel(control, section)) {
      continue
    }

    unlabeledIndex += 1
    control.attribs = control.attribs ?? {}
    control.attribs["aria-label"] = unlabeledIndex === 1 ? "Answer" : `Answer ${unlabeledIndex}`
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeFillInTableSection(section: any): void {
  const tables = DomUtils.findAll(
    (el) => el.type === "tag" && el.name === "table",
    section.children ?? [],
  )

  for (const table of tables) {
    const thead = DomUtils.findOne(
      (el) => el.type === "tag" && el.name === "thead",
      table.children ?? [],
      false,
    )
    const tbody = DomUtils.findOne(
      (el) => el.type === "tag" && el.name === "tbody",
      table.children ?? [],
      false,
    )

    if (thead) {
      const headerCells = DomUtils.findAll(
        (el) => el.type === "tag" && el.name === "th",
        thead.children ?? [],
      )
      headerCells.forEach((cell, index) => {
        const text = findReadableText(cell)
        if (index === 0 && text.length === 0) {
          cell.name = "td"
          delete cell.attribs?.scope
          return
        }
        cell.attribs = cell.attribs ?? {}
        cell.attribs.scope = cell.attribs.scope ?? "col"
      })
    }

    if (tbody) {
      const rows = DomUtils.findAll(
        (el) => el.type === "tag" && el.name === "tr",
        tbody.children ?? [],
      )
      for (const row of rows) {
        const cells = (row.children ?? []).filter((child: any) => child.type === "tag")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const firstCell: any = cells[0]
        if (!firstCell || !isTableCell(firstCell, "td")) {
          continue
        }
        const text = findReadableText(firstCell)
        if (text.length === 0) {
          continue
        }
        firstCell.name = "th"
        firstCell.attribs = firstCell.attribs ?? {}
        firstCell.attribs.scope = firstCell.attribs.scope ?? "row"
      }
    }
  }

  ensureFillInTableLabels(section)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function elementChildren(node: any, tagName?: string): any[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (node?.children ?? []).filter((child: any) => child.type === "tag" && (!tagName || child.name === tagName))
}

/** The rows that belong to this table, never those of a table nested in a cell. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function ownTableRows(table: any): { headRows: any[]; bodyRows: any[] } {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const headRows: any[] = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bodyRows: any[] = []
  for (const child of elementChildren(table)) {
    if (child.name === "thead") headRows.push(...elementChildren(child, "tr"))
    else if (child.name === "tbody" || child.name === "tfoot") bodyRows.push(...elementChildren(child, "tr"))
    else if (child.name === "tr") bodyRows.push(child)
  }
  return { headRows, bodyRows }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function rowCells(row: any): any[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return elementChildren(row).filter((cell: any) => cell.name === "th" || cell.name === "td")
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function cellSpan(cell: any, attribute: "colspan" | "rowspan"): number {
  const span = Number.parseInt(cell.attribs?.[attribute] ?? "1", 10)
  return Number.isFinite(span) && span > 1 ? span : 1
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function hasAttribute(node: any, name: string): boolean {
  return typeof node.attribs?.[name] === "string" && node.attribs[name].trim().length > 0
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function tableHasAccessibleName(table: any): boolean {
  if (hasAttribute(table, "aria-label") || hasAttribute(table, "aria-labelledby")) return true
  return elementChildren(table, "caption").some((caption) => findReadableText(caption).length > 0)
}

const CELL_WEIGHT_CLASS = /^(?:[a-z-]+:)*!?font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\[)/
const CELL_ALIGN_CLASS = /^(?:[a-z-]+:)*!?text-(?:left|center|right|start|end|justify)$/

/**
 * A promoted `<td>` keeps the weight and alignment it had: browsers draw `<th>`
 * bold and centred, which would restyle every existing table on re-packaging.
 * Only the properties the cell does not already set are pinned.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function promoteToRowHeader(cell: any): void {
  const classes: string[] = (cell.attribs?.class ?? "").split(/\s+/).filter(Boolean)
  const style: string = cell.attribs?.style ?? ""
  const pinned: string[] = []
  if (!classes.some((name) => CELL_WEIGHT_CLASS.test(name)) && !/font(?:-weight)?\s*:/i.test(style)) {
    pinned.push("font-weight:inherit")
  }
  if (!classes.some((name) => CELL_ALIGN_CLASS.test(name)) && !/text-align\s*:/i.test(style)) {
    pinned.push("text-align:inherit")
  }
  cell.name = "th"
  cell.attribs = cell.attribs ?? {}
  cell.attribs.scope = "row"
  if (pinned.length > 0) {
    const existing = style.trim().replace(/;$/, "")
    cell.attribs.style = [existing, ...pinned].filter(Boolean).join(";")
  }
}

/**
 * Header associations for data tables (#496, WAI Tables Tutorial). Every rule
 * is one a screen reader needs and the markup already implies, so the result
 * is the same table with the relationships written down:
 *
 * - a table whose title is a lone header cell spanning the whole first row is
 *   named by it (`aria-labelledby`) when it has no caption or label;
 * - header cells in a header row get `scope="col"`, and a header cell that
 *   opens a data row gets `scope="row"`;
 * - an empty header cell becomes a plain cell, as an empty `<th>` is announced
 *   as a header with no name;
 * - when the header row opens with that empty corner, the first cell of each
 *   data row labels the row and becomes `<th scope="row">`.
 *
 * An explicit `scope` is never changed, a spanning header is left to the
 * browser's own algorithm, and nothing here adds or removes text. A grid built
 * from `<div>`s is not a table to this function: it cannot tell which blocks
 * are cells, so that case is the render prompt's to prevent.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeDataTable(table: any, fallbackId: string): void {
  // A layout table says so itself and has no headers to associate.
  if (["presentation", "none"].includes((table.attribs?.role ?? "").trim().toLowerCase())) return

  const { headRows, bodyRows } = ownTableRows(table)
  const rows = [...headRows, ...bodyRows]
  if (rows.length === 0) return

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const isAllHeaders = (row: any) => {
    const cells = rowCells(row)
    return cells.length > 0 && cells.every((cell) => cell.name === "th")
  }

  // A title row: one header cell, spanning columns, alone in the first row.
  const firstCells = rowCells(rows[0])
  const titleCell =
    rows.length > 1 && firstCells.length === 1 && firstCells[0].name === "th" &&
    cellSpan(firstCells[0], "colspan") > 1 && findReadableText(firstCells[0]).length > 0
      ? firstCells[0]
      : null
  if (titleCell && !tableHasAccessibleName(table)) {
    titleCell.attribs = titleCell.attribs ?? {}
    if (!hasAttribute(titleCell, "id")) {
      const dataId = titleCell.attribs["data-id"]?.trim()
      titleCell.attribs.id = `table-title-${(dataId || fallbackId).replace(/[^A-Za-z0-9_-]+/g, "-")}`
    }
    table.attribs = table.attribs ?? {}
    table.attribs["aria-labelledby"] = titleCell.attribs.id
  }

  // Column header rows: every row of <thead>, or without one the leading rows
  // made only of header cells (the title row is not one of them).
  const titleRow = titleCell ? rows[0] : null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const columnHeaderRows: any[] = headRows.filter((row) => row !== titleRow)
  // A <thead> that holds only the title leaves them to be found the same way.
  if (columnHeaderRows.length === 0) {
    for (const row of bodyRows) {
      if (row === titleRow) continue
      if (!isAllHeaders(row)) break
      columnHeaderRows.push(row)
    }
  }
  // A table of one all-header row has no data to head; leave it alone.
  const dataRows = bodyRows.filter((row) => row !== titleRow && !columnHeaderRows.includes(row))
  if (dataRows.length === 0) return

  let emptyCorner = false
  columnHeaderRows.forEach((row, rowIndex) => {
    rowCells(row).forEach((cell, cellIndex) => {
      if (cell.name !== "th") return
      if (findReadableText(cell).length === 0 && !hasAttribute(cell, "aria-label")) {
        // Images and controls are content too; only a truly empty cell is demoted.
        if (DomUtils.findOne((el) => el.type === "tag" && ["img", "svg", "input", "textarea", "select", "math"].includes(el.name), cell.children ?? [], true)) return
        cell.name = "td"
        delete cell.attribs?.scope
        if (rowIndex === 0 && cellIndex === 0) emptyCorner = true
        return
      }
      if (hasAttribute(cell, "scope") || cellSpan(cell, "colspan") > 1) return
      cell.attribs = cell.attribs ?? {}
      cell.attribs.scope = "col"
    })
  })
  const leadingCell = columnHeaderRows.length > 0 ? rowCells(columnHeaderRows[0])[0] : undefined
  if (leadingCell?.name === "td" && findReadableText(leadingCell).length === 0) emptyCorner = true

  for (const row of dataRows) {
    const cells = rowCells(row)
    const first = cells[0]
    if (!first || cells.length < 2) continue
    if (first.name === "th") {
      if (!hasAttribute(first, "scope") && cellSpan(first, "colspan") === 1 && findReadableText(first).length > 0 && cells.slice(1).some((cell) => cell.name === "td")) {
        first.attribs = first.attribs ?? {}
        first.attribs.scope = "row"
      }
      continue
    }
    if (emptyCorner && cellSpan(first, "colspan") === 1 && findReadableText(first).length > 0) promoteToRowHeader(first)
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeDataTables(section: any): void {
  const tables = DomUtils.findAll((el) => el.type === "tag" && el.name === "table", section.children ?? [])
  const sectionId = section.attribs?.["data-section-id"]?.trim() || "section"
  tables.forEach((table, index) => normalizeDataTable(table, `${sectionId}-${index + 1}`))
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeSectionSemantics(section: any): void {
  const role = section.attribs?.role?.trim().toLowerCase()
  if (role === "article" || role === "activity") {
    delete section.attribs?.role
  }

  if (section.attribs?.["data-section-type"] === "activity_matching") {
    normalizeMatchingSection(section)
  }

  if (section.attribs?.["data-section-type"] === "activity_true_false") {
    normalizeTrueFalseSection(section)
  }

  if (section.attribs?.["data-section-type"] === "activity_fill_in_a_table") {
    normalizeFillInTableSection(section)
  }

  // After the fill-in-a-table rules, which decide that section type's own
  // header cells; these only fill in what is still unstated.
  normalizeDataTables(section)
}

export function normalizeHtmlSectionSemantics(html: string): string {
  const doc = parseDocument(html)
  const sections = DomUtils.findAll(
    (el) => el.type === "tag" && el.name === "section",
    doc.children,
  )

  for (const section of sections) {
    normalizeSectionSemantics(section)
  }

  return serializeHtml(doc)
}

export function promoteFirstHeadingToH1(html: string): string {
  if (/<h1\b/i.test(html)) return html
  return html.replace(/<h([2-6])(\b[^>]*)>([\s\S]*?)<\/h\1>/i, '<h1$2>$3</h1>')
}

export function normalizeSectionRoles(html: string): string {
  return normalizeHtmlSectionSemantics(html)
}

/** HTML tolerates things XML does not. Repair them in the tree so the
 * serialized document is well-formed: characters XML forbids, comments that
 * contain "--" or end in "-", and `xlink:` attributes without a namespace. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function repairForXml(nodes: any[]): void {
  for (const node of nodes) {
    if (node.type === "text") node.data = stripXmlInvalid(node.data ?? "")
    else if (node.type === "comment") {
      const data = stripXmlInvalid(node.data ?? "").replace(/-(?=-)/g, "- ")
      node.data = data.endsWith("-") ? data + " " : data
    }
    if (node.attribs) {
      for (const [name, value] of Object.entries(node.attribs as Record<string, string>)) node.attribs[name] = stripXmlInvalid(value)
      if (Object.keys(node.attribs).some(name => name.startsWith("xlink:")) && !("xmlns:xlink" in node.attribs)) {
        node.attribs["xmlns:xlink"] = "http://www.w3.org/1999/xlink"
      }
    }
    if (node.children) repairForXml(node.children)
  }
}

export function htmlToXhtml(html: string): string {
  const doc = parseDocument(html)
  repairForXml(doc.children)
  let xhtml = serializeHtml(doc, { xmlMode: true })
  // Replace common HTML named entities not valid in XML
  xhtml = xhtml.replace(/&nbsp;/g, "&#160;")
  xhtml = xhtml.replace(/&mdash;/g, "&#8212;")
  xhtml = xhtml.replace(/&ndash;/g, "&#8211;")
  xhtml = xhtml.replace(/&lsquo;/g, "&#8216;")
  xhtml = xhtml.replace(/&rsquo;/g, "&#8217;")
  xhtml = xhtml.replace(/&ldquo;/g, "&#8220;")
  xhtml = xhtml.replace(/&rdquo;/g, "&#8221;")
  xhtml = xhtml.replace(/&hellip;/g, "&#8230;")
  xhtml = xhtml.replace(/&bull;/g, "&#8226;")
  xhtml = xhtml.replace(/&copy;/g, "&#169;")
  return xhtml
}
