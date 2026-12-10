import { describe, expect, it } from "vitest"
import { normalizeHtmlSectionSemantics } from "../html-semantics.js"

describe("normalizeHtmlSectionSemantics", () => {
  it("keeps non-ASCII text and attributes literal and escapes only what HTML requires (#907)", () => {
    const html = `<section data-section-type="text_only"><p data-id="tx1" title="Año">Niño á ¿Qué? “x” &amp; &lt;</p></section>`
    const out = normalizeHtmlSectionSemantics(html)
    expect(out).toContain('<p data-id="tx1" title="Año">Niño á ¿Qué? “x” &amp; &lt;</p>')
    expect(out).not.toMatch(/&#x/)
  })

  describe("data tables (#496)", () => {
    const section = (table: string) => `<section data-section-type="text_only" data-section-id="sec1">${table}</section>`

    it("scopes column headers and the header that opens each data row", () => {
      const out = normalizeHtmlSectionSemantics(section(
        `<table><thead><tr><th data-id="h1">Month</th><th data-id="h2">Low</th></tr></thead>` +
        `<tbody><tr><th data-id="r1">January</th><td data-id="c1">3</td></tr></tbody></table>`,
      ))
      expect(out).toContain('<th data-id="h1" scope="col">Month</th>')
      expect(out).toContain('<th data-id="h2" scope="col">Low</th>')
      expect(out).toContain('<th data-id="r1" scope="row">January</th>')
    })

    it("treats a leading all-header row as column headers when there is no thead", () => {
      const out = normalizeHtmlSectionSemantics(section(
        `<table><tr><th>Month</th><th>Low</th></tr><tr><td>January</td><td>3</td></tr></table>`,
      ))
      expect(out).toContain('<th scope="col">Month</th><th scope="col">Low</th>')
      // "Month" names the first column, so its cells are not provably row headers.
      expect(out).toContain("<td>January</td>")
    })

    it("turns the empty corner into a plain cell and the first column into row headers", () => {
      const out = normalizeHtmlSectionSemantics(section(
        `<table><thead><tr><th></th><th>Monday</th></tr></thead>` +
        `<tbody><tr><td class="px-2">9:00</td><td>Maths</td></tr>` +
        `<tr><td class="font-bold text-center">10:00</td><td>Art</td></tr></tbody></table>`,
      ))
      expect(out).toContain('<td></td><th scope="col">Monday</th>')
      // The promoted cell keeps the weight and alignment it had as a <td>.
      expect(out).toContain('<th class="px-2" scope="row" style="font-weight:inherit;text-align:inherit">9:00</th>')
      expect(out).toContain('<th class="font-bold text-center" scope="row">10:00</th>')
      expect(out).toContain("<td>Maths</td>")
    })

    it("recognises a corner the author already wrote as an empty td", () => {
      const out = normalizeHtmlSectionSemantics(section(
        `<table><thead><tr><td></td><th>Monday</th></tr></thead><tbody><tr><td>9:00</td><td>Maths</td></tr></tbody></table>`,
      ))
      expect(out).toMatch(/<th scope="row"[^>]*>9:00<\/th>/)
    })

    it("names a table by its spanning title cell without moving it", () => {
      const out = normalizeHtmlSectionSemantics(section(
        `<table><thead><tr><th colspan="3" data-id="tx 9">Temperatures</th></tr>` +
        `<tr><th>Month</th><th>Low</th><th>High</th></tr></thead>` +
        `<tbody><tr><td>January</td><td>3</td><td>9</td></tr></tbody></table>`,
      ))
      expect(out).toContain('<table aria-labelledby="table-title-tx-9">')
      expect(out).toContain('<th colspan="3" data-id="tx 9" id="table-title-tx-9">Temperatures</th>')
      expect(out).toContain('<th scope="col">Month</th>')
    })

    it("finds the column headers in the body when the thead holds only the title", () => {
      const out = normalizeHtmlSectionSemantics(section(
        `<table><thead><tr><th colspan="2" data-id="t1">Title</th></tr></thead>` +
        `<tbody><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>`,
      ))
      expect(out).toContain('<th scope="col">A</th><th scope="col">B</th>')
    })

    it("falls back to the section and table position for a title with no data-id", () => {
      const table = `<table><tr><th colspan="2">Title</th></tr><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>`
      const out = normalizeHtmlSectionSemantics(section(table + table))
      expect(out).toContain('aria-labelledby="table-title-sec1-1"')
      expect(out).toContain('aria-labelledby="table-title-sec1-2"')
    })

    it.each([
      [`<caption>Temperatures</caption>`, ""],
      ["", ` aria-label="Temperatures"`],
    ])("leaves a table that already has a name alone (%s%s)", (caption, attribute) => {
      const out = normalizeHtmlSectionSemantics(section(
        `<table${attribute}>${caption}<tr><th colspan="2">Title</th></tr><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>`,
      ))
      expect(out).not.toContain("aria-labelledby")
    })

    it("never overrides an explicit scope, a spanning header or a layout table", () => {
      const explicit = `<table><thead><tr><th scope="row">A</th><th colspan="2">B</th></tr></thead><tbody><tr><td>1</td><td>2</td><td>3</td></tr></tbody></table>`
      expect(normalizeHtmlSectionSemantics(section(explicit))).toBe(section(explicit))
      const layout = `<table role="presentation"><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>`
      expect(normalizeHtmlSectionSemantics(section(layout))).toBe(section(layout))
    })

    it("keeps a header cell that holds only an image", () => {
      const out = normalizeHtmlSectionSemantics(section(
        `<table><thead><tr><th><img data-id="im1" src="x.png"></th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>`,
      ))
      expect(out).toContain('<th><img data-id="im1" src="x.png"></th>')
      expect(out).toContain("<td>1</td>")
    })

    it("does not read the rows of a nested table as the outer table's rows", () => {
      const out = normalizeHtmlSectionSemantics(section(
        `<table><tr><td><table><tr><th>In</th><th>Out</th></tr><tr><td>1</td><td>2</td></tr></table></td><td>x</td></tr></table>`,
      ))
      expect(out).toContain('<th scope="col">In</th><th scope="col">Out</th>')
      expect(out).toContain("<td>x</td>")
    })

    it("is stable when applied twice", () => {
      const once = normalizeHtmlSectionSemantics(section(
        `<table><thead><tr><th colspan="2" data-id="t1">Timetable</th></tr><tr><th></th><th>Monday</th></tr></thead>` +
        `<tbody><tr><td>9:00</td><td>Maths</td></tr></tbody></table>`,
      ))
      expect(normalizeHtmlSectionSemantics(once)).toBe(once)
    })
  })
})
