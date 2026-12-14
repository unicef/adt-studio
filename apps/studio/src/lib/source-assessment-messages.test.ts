import { describe, it, expect, vi } from "vitest"
import { SOURCE_FINDING_KINDS, SourceRecommendation, type SourceFinding, type SourceFindingKind } from "@adt/types"

// The Lingui macros are compile-time; the root vitest config does not load the
// plugin, so stand them in the way the other studio unit tests do.
vi.mock("@lingui/core/macro", () => ({
  msg(strings: TemplateStringsArray | { message: string }, ...values: unknown[]) {
    if (!Array.isArray(strings)) return { id: (strings as { message: string }).message }
    let text = ""
    for (let i = 0; i < strings.length; i += 1) {
      text += strings[i]
      if (i < values.length) text += String(values[i])
    }
    return { id: text }
  },
  plural(count: number, forms: { one: string; other: string }) {
    return (count === 1 ? forms.one : forms.other).replace("#", String(count))
  },
}))

const {
  SOURCE_FINDING_MESSAGES, RECOMMENDATION_MESSAGES, describeSourceFinding, describeSourceFindingGroup, describeSourceRecommendation,
} = await import("./source-assessment-messages")

const i18n = {
  locale: "en",
  _: (d: { id?: string }) => d.id ?? "",
  number: (value: number, options?: Intl.NumberFormatOptions) => new Intl.NumberFormat("en", options).format(value),
} as never

/** The params each rule emits (packages/pipeline/src/source-assessment.ts). */
const PARAMS: Record<SourceFindingKind, SourceFinding["params"]> = {
  "text-layer-empty": { count: 3, total: 10, ratio: 0.3 },
  "ink-without-text": { ink: 0.12 },
  "blank-page": { ink: 0 },
  "text-unmapped-glyphs": { unmapped: 4, replacement: 1, total: 200, ratio: 0.025 },
  "script-mismatch": { language: "ar", languageScript: "Arab", textScript: "Latn" },
  "hidden-text-layer": { invisible: 180, total: 200, ratio: 0.9 },
  "mixed-page-types": { digital: 40, scanned: 6 },
  "raster-overlay-split": { pairs: 2, hidden: 1, mode: "off" },
  "raster-tiles": { tiles: 4, groups: 1, mode: "auto" },
  "raster-occluded": { rasters: 2, coveredRatio: 0.3512, byKind: "fill" },
  "figure-render-holes": { figures: 1, rasters: 2, mode: "auto" },
  "whole-page-figure": { count: 5, total: 20, ratio: 0.25, liveTextOverlap: 2 },
  "low-resolution-raster": { count: 3, total: 12, minDpi: 71.5, uniform: false },
  "needs-convert-colorspace": { count: 7, cmyk: 6, indexed: 1, separation: 0, lab: 0 },
  "layered-artwork": { count: 4, blend: 1, opacity: 2, clip: 1, stencil: 0, softMask: 1 },
  "image-decode-failed": { images: 1, figures: 2 },
  "duplicate-images": { duplicates: 12, extracted: 80, ratio: 0.15 },
  "page-geometry": { size: 2, rotated: 1, boxes: 3, width: 595.3, height: 841.9 },
  "spreads-unmarked": { leads: [4, 10] },
  "watermark-detected": { pages: 30 },
  "pdf-encrypted": { copy: false, accessibility: true, print: false },
  "optional-content": { layers: 3, off: 1, names: ["English", "Français", "Print marks"] },
  "pdf-container": { form: "none", portfolio: false, attachments: 2 },
  "book-scale": { pages: 420, megapixels: 812.4 },
  "shape-flood": { shapes: 2400, rasters: 3 },
}
const describe_ = (kind: SourceFindingKind, params = PARAMS[kind]) => describeSourceFinding({ kind, params }, i18n)

describe("source finding messages", () => {
  it("AC-14: every finding kind has a translated title, description and recommendation", () => {
    expect(Object.keys(SOURCE_FINDING_MESSAGES).sort()).toEqual([...SOURCE_FINDING_KINDS].sort())
    for (const kind of SOURCE_FINDING_KINDS) {
      const text = describe_(kind)
      expect(text.title, kind).not.toBe("")
      expect(text.description, kind).not.toBe("")
      // No parameter is left unresolved, and none reads as a missing value.
      expect(text.description, kind).not.toMatch(/undefined|NaN|\[object|\{\w+\}/)
      // An older or damaged node without its params still gets a sentence.
      expect(describe_(kind, {}).description, kind).not.toMatch(/undefined|NaN|\[object/)
    }

    // Every recommendation the contract allows has wording: each setting a label, each action a sentence or none.
    const [setting, action] = SourceRecommendation.options
    expect(Object.keys(RECOMMENDATION_MESSAGES.setting).sort()).toEqual([...setting.shape.key.options].sort())
    expect(Object.keys(RECOMMENDATION_MESSAGES.action).sort()).toEqual([...action.shape.action.options].sort())
    for (const key of setting.shape.key.options) {
      expect(describeSourceRecommendation({ type: "setting", key }, i18n), key).toMatchObject({ type: "setting", key, value: null })
      expect(describeSourceRecommendation({ type: "setting", key }, i18n)?.type === "setting" && describeSourceRecommendation({ type: "setting", key }, i18n)).toHaveProperty("label")
    }
    for (const name of action.shape.action.options) {
      const text = describeSourceRecommendation({ type: "action", action: name, params: { start: 3, end: 40, leads: [4] } }, i18n)
      if (name === "none") expect(text).toBeNull()
      else expect(text, name).toMatchObject({ type: "action", action: name, text: expect.stringMatching(/\S/) })
    }
  })

  it("AC-14: every kind the rules report once per page has a sentence for the whole group", () => {
    // The kinds of the page-scoped rules in `@adt/pipeline` (signal rules, pairwise rules, blank pages, covered images, shape floods).
    const perPage = [
      "ink-without-text", "blank-page", "text-unmapped-glyphs", "hidden-text-layer", "raster-overlay-split",
      "raster-tiles", "raster-occluded", "figure-render-holes", "image-decode-failed", "shape-flood",
    ] as const
    for (const kind of perPage) {
      const group = describeSourceFindingGroup(kind, i18n)
      expect(group.title, kind).toBe(describeSourceFinding({ kind, params: {} }, i18n).title)
      expect(group.summary.length, kind).toBeGreaterThan(15)
      // It speaks of the pages together: no count of one page, and not "this page".
      expect(group.summary, kind).not.toMatch(/\d|this page/i)
    }
    // A kind reported once for the book has none, and a kind this app does not know keeps its name.
    // The group sentence says what the page sentence says: not every page without text is a scan.
    expect(describeSourceFindingGroup("ink-without-text", i18n).summary)
      .toBe("These pages show content, but the PDF holds no text for them. They may be scans, or a PDF made for printing whose text became shapes or images.")
    expect(describeSourceFindingGroup("book-scale", i18n)).toEqual({ title: describeSourceFinding({ kind: "book-scale", params: {} }, i18n).title, summary: "" })
    expect(describeSourceFindingGroup("some-new-kind" as never, i18n)).toEqual({ title: "some-new-kind", summary: "" })
  })

  it("puts the rule's numbers into the sentence, singular and plural", () => {
    expect(describe_("text-layer-empty").description).toBe("3 of 10 pages have no text in the PDF. Their text can only be read from the page image.")
    expect(describe_("text-layer-empty", { count: 1, total: 10 }).description).toBe("1 of 10 pages has no text in the PDF. Its text can only be read from the page image.")
    // Glyphs without a character and replacement characters are counted together.
    expect(describe_("text-unmapped-glyphs").description).toContain("5 of 200 characters")
    expect(describe_("raster-occluded").description).toContain("up to 35%")
    expect(describe_("low-resolution-raster").description).toContain("3 of 12 images")
    expect(describe_("low-resolution-raster").description).toContain("71.5")
    // Images and figures that were dropped are counted together.
    expect(describe_("image-decode-failed").description).toContain("3 images or figures")
    expect(describe_("book-scale").description).toContain("420 pages")
    expect(describe_("book-scale").description).toContain("812.4")
  })

  it("names scripts, languages and lists in words", () => {
    const mismatch = describe_("script-mismatch").description
    expect(mismatch).toContain("Latin")
    expect(mismatch).toContain("Arabic")
    expect(mismatch).not.toMatch(/Latn|Arab\b/)
    expect(describe_("spreads-unmarked").description).toContain("pages 4 and 10")
    expect(describe_("optional-content").description).toContain("English, Français, and Print marks")
    // Only what the PDF restricts is named.
    const restricted = describe_("pdf-encrypted").description
    expect(restricted).toContain("copying text and printing")
    expect(restricted).not.toContain("assistive")
  })

  it("says what the params say and nothing else", () => {
    // Removal off: what was found. Removal on: what was taken out.
    expect(describe_("watermark-detected").description).toContain("found on 30 pages")
    const removed = describe_("watermark-detected", { removedText: 12, removedImage: 0 }).description
    expect(removed).toContain("removed from 12 pages")
    expect(removed).not.toContain("images of")

    expect(describe_("raster-overlay-split").description).toContain("1 of them is hidden")
    expect(describe_("raster-overlay-split", { pairs: 2, hidden: 0 }).description).not.toContain("hidden")
    expect(describe_("whole-page-figure", { count: 5, total: 20, liveTextOverlap: 0 }).description).not.toContain("text on top")
    expect(describe_("low-resolution-raster", { count: 3, total: 3, minDpi: 72, uniform: true }).description).toContain("compressed")
    expect(describe_("low-resolution-raster").description).not.toContain("compressed")

    // Size and rotation are named when they deviate; the boxes only when nothing else does.
    const geometry = describe_("page-geometry").description
    expect(geometry).toContain("2 pages have another size")
    expect(geometry).toContain("1 page is rotated")
    expect(geometry).not.toContain("crop")
    expect(describe_("page-geometry", { size: 0, rotated: 0, boxes: 3, width: 595, height: 842 }).description)
      .toBe("3 pages have a crop or trim box that differs from the full page.")
    expect(describe_("page-geometry", { size: 0, rotated: 2, boxes: 3, width: 595, height: 842 }).description).toBe("2 pages are rotated.")

    expect(describe_("pdf-container").description).toBe("2 attached files were not extracted.")
    expect(describe_("pdf-container", { form: "dynamic", portfolio: false, attachments: 0 }).description).toContain("dynamic form")
    const staticPortfolio = describe_("pdf-container", { form: "static", portfolio: true, attachments: 0 }).description
    expect(staticPortfolio).toContain("portfolio")
    expect(staticPortfolio).toContain("XFA")
    expect(staticPortfolio).not.toMatch(/dynamic|attached/)
    expect(describe_("pdf-container", { form: "none", portfolio: false, attachments: 0 }).description).not.toBe("")
    // A page with ink and no text is not always a scan: a PDF made for printing can hold its text as shapes or images.
    expect(describe_("ink-without-text").description)
      .toBe("This page shows content, but the PDF holds no text for it. It may be a scan, or a PDF made for printing whose text became shapes or images.")

    // All layers on: nothing is missing, so there is nothing to do.
    expect(describe_("optional-content", { layers: 2, off: 0, names: [] }).description)
      .toBe("The PDF has 2 layers. All of them were extracted.")
    // A layer off: say what to do if it matters (2026-12-14 manual test: "What should the user do?").
    expect(describe_("optional-content").description).toContain("1 layer is off by default and was not extracted.")
    expect(describe_("optional-content").description)
      .toContain("If it holds content you need, such as another language, get a PDF exported with that layer turned on.")
    expect(describe_("optional-content", { layers: 3, off: 2, names: [] }).description)
      .toContain("If they hold content you need, such as another language, get a PDF exported with those layers turned on.")

    // Either count can be the small one: each gets its own number form, and no images are not mentioned.
    expect(describe_("shape-flood").description).toMatch(/^This page has 2,?400 drawing shapes\. It also has 3 images\. Its figures may/)
    expect(describe_("shape-flood", { shapes: 2400, rasters: 1 }).description).toContain("It also has 1 image.")
    expect(describe_("shape-flood", { shapes: 1, rasters: 300 }).description).toContain("This page has 1 drawing shape.")
    expect(describe_("shape-flood", { shapes: 2400, rasters: 0 }).description).not.toMatch(/image/)
  })

  it("gives a kind this app does not know its own name and no sentence", () => {
    expect(describeSourceFinding({ kind: "later-kind" as SourceFindingKind, params: { count: 1 } }, i18n)).toEqual({ title: "later-kind", description: "" })
  })

  it("gives a setting or an action this app does not know no wording, without failing", () => {
    expect(describeSourceRecommendation({ type: "setting", key: "later_setting", value: true } as never, i18n)).toBeNull()
    expect(describeSourceRecommendation({ type: "action", action: "later-action" } as never, i18n)).toBeNull()
  })

  it("words a setting with the label and the value its control shows", () => {
    expect(describeSourceRecommendation({ type: "setting", key: "figure_extraction_mode", value: "auto" }, i18n))
      .toEqual({ type: "setting", key: "figure_extraction_mode", label: "Figure Extraction", value: "Auto" })
    expect(describeSourceRecommendation({ type: "setting", key: "remove_watermarks", value: true }, i18n))
      .toEqual({ type: "setting", key: "remove_watermarks", label: "Remove Watermarks", value: "On" })
    expect(describeSourceRecommendation({ type: "setting", key: "image_filters.segmentation", value: true }, i18n))
      .toEqual({ type: "setting", key: "image_filters.segmentation", label: "LLM image segmentation", value: "On" })
    // No value: the user is asked to check the setting.
    expect(describeSourceRecommendation({ type: "setting", key: "editing_language" }, i18n))
      .toEqual({ type: "setting", key: "editing_language", label: "Editing Language", value: null })
    expect(describeSourceRecommendation({ type: "setting", key: "editing_language", value: "fr" }, i18n)).toMatchObject({ value: "French" })
    // A value this app has no label for is shown as it is.
    expect(describeSourceRecommendation({ type: "setting", key: "figure_extraction_mode", value: "smart" }, i18n)).toMatchObject({ value: "smart" })
  })

  it("words an action, with its parameters where it has them", () => {
    expect(describeSourceRecommendation({ type: "action", action: "trim-page-range", params: { start: 3, end: 40 } }, i18n))
      .toEqual({ type: "action", action: "trim-page-range", text: "Set the page range to 3–40 to leave this page out." })
    expect(describeSourceRecommendation({ type: "action", action: "none" }, i18n)).toBeNull()
  })
})
