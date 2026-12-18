import type { I18n, MessageDescriptor } from "@lingui/core"
import { msg, plural } from "@lingui/core/macro"
import type { SourceFinding, SourceFindingKind, SourceRecommendation } from "@adt/types"

/**
 * Translated wording for the source assessment (SPEC-0021, §Studio).
 *
 * Findings arrive as data: a kind, a severity and the numbers the rule measured.
 * The rules run in `@adt/pipeline`, which has no access to these catalogs, so the
 * wording belongs here. Layer names and language tags are data and stay verbatim.
 * A param a finding does not carry reads as zero or as nothing, so an entry never
 * prints a missing value.
 */
type Params = SourceFinding["params"]
type SettingRecommendation = Extract<SourceRecommendation, { type: "setting" }>
type ActionRecommendation = Extract<SourceRecommendation, { type: "action" }>
type SettingKey = SettingRecommendation["key"]
type ActionName = ActionRecommendation["action"]

export interface SourceFindingMessage {
  title: MessageDescriptor
  /** One or more sentences built from the finding's params. */
  description: (params: Params, i18n: I18n) => string
  /**
   * For a kind the rules report once per page: what it means, said of the pages
   * together and without the numbers of one page. It heads the row that gathers
   * those findings; each page keeps its own `description`.
   */
  summary?: MessageDescriptor
}

export interface SourceFindingText {
  title: string
  description: string
}

/** A recommendation in words: a setting as the label and value its control shows, an action as a sentence. */
export type SourceRecommendationText =
  | { type: "setting"; key: SettingKey; label: string; value: string | null }
  | { type: "action"; action: ActionName; text: string }

const count = (value: Params[string] | undefined): number => (typeof value === "number" && Number.isFinite(value) ? value : 0)
const word = (value: Params[string] | undefined): string => (typeof value === "string" ? value : "")
const items = (value: Params[string] | undefined): Array<string | number> => (Array.isArray(value) ? value : [])

const sentences = (...parts: Array<string | false>) => parts.filter(Boolean).join(" ")
const percent = (ratio: number, i18n: I18n) => i18n.number(ratio, { style: "percent", maximumFractionDigits: 0 })
const listed = (values: Array<string | number>, i18n: I18n) =>
  new Intl.ListFormat(i18n.locale, { style: "long", type: "conjunction" }).format(values.map(String))

/** The name of a script or language code in the interface language; the code itself when it has none. */
function displayName(type: "script" | "language", code: string, i18n: I18n): string {
  try {
    return new Intl.DisplayNames([i18n.locale], { type }).of(code) ?? code
  } catch {
    return code
  }
}

export const SOURCE_FINDING_MESSAGES: Record<SourceFindingKind, SourceFindingMessage> = {
  "text-layer-empty": {
    title: msg`Pages without a text layer`,
    description: (params, i18n) => {
      const pages = count(params.count)
      const total = count(params.total)
      return i18n._(msg({
        message: plural(pages, {
          one: `# of ${total} pages has no text in the PDF. Its text can only be read from the page image.`,
          other: `# of ${total} pages have no text in the PDF. Their text can only be read from the page image.`,
        }),
      }))
    },
  },
  "ink-without-text": {
    title: msg`Content without text`,
    description: (_params, i18n) => i18n._(msg`This page shows content, but the PDF holds no text for it. It may be a scan, or a PDF made for printing whose text became shapes or images.`),
    summary: msg`These pages show content, but the PDF holds no text for them. They may be scans, or a PDF made for printing whose text became shapes or images.`,
  },
  "blank-page": {
    title: msg`Blank page`,
    description: (_params, i18n) => i18n._(msg`This page is blank.`),
    summary: msg`These pages are blank.`,
  },
  "text-unmapped-glyphs": {
    title: msg`Characters that cannot be read`,
    description: (params, i18n) => {
      const unreadable = count(params.unmapped) + count(params.replacement)
      const total = Math.max(count(params.total), unreadable)
      return i18n._(msg({
        message: plural(unreadable, {
          one: `# of ${total} characters on this page cannot be read as text. Words may be missing or wrong.`,
          other: `# of ${total} characters on this page cannot be read as text. Words may be missing or wrong.`,
        }),
      }))
    },
    summary: msg`Some characters on these pages cannot be read as text. Words may be missing or wrong.`,
  },
  "script-mismatch": {
    title: msg`Text in another script`,
    description: (params, i18n) => {
      const textScript = displayName("script", word(params.textScript), i18n)
      const languageScript = displayName("script", word(params.languageScript), i18n)
      const language = displayName("language", word(params.language), i18n)
      return i18n._(msg`Most of the text is in ${textScript} script, but the editing language (${language}) is written in ${languageScript} script.`)
    },
  },
  "hidden-text-layer": {
    title: msg`Hidden text layer`,
    description: (params, i18n) => {
      const invisible = count(params.invisible)
      const total = count(params.total)
      return i18n._(msg({
        message: plural(invisible, {
          one: `# of ${total} characters on this page is invisible. On a scanned page this is usually text from automatic recognition (OCR), which can contain errors.`,
          other: `# of ${total} characters on this page are invisible. On a scanned page this is usually text from automatic recognition (OCR), which can contain errors.`,
        }),
      }))
    },
    summary: msg`These pages have invisible characters. On a scanned page this is usually text from automatic recognition (OCR), which can contain errors.`,
  },
  "mixed-page-types": {
    title: msg`Scanned and digital pages mixed`,
    description: (params, i18n) => {
      const scanned = count(params.scanned)
      const digital = count(params.digital)
      return i18n._(msg`The book mixes scanned pages (${scanned}) with digital pages (${digital}). The scanned pages have no text of their own.`)
    },
  },
  "raster-overlay-split": {
    title: msg`Picture split into overlapping images`,
    description: (params, i18n) => {
      const pairs = count(params.pairs)
      const hidden = count(params.hidden)
      return sentences(
        i18n._(msg({
          message: plural(pairs, {
            one: "# small image lies on a larger one on this page. They are extracted as separate images.",
            other: "# small images lie on larger ones on this page. They are extracted as separate images.",
          }),
        })),
        hidden > 0 && i18n._(msg({
          message: plural(hidden, {
            one: "# of them is hidden behind the larger image on the page.",
            other: "# of them are hidden behind the larger image on the page.",
          }),
        })),
      )
    },
    summary: msg`On these pages small images lie on larger ones. They are extracted as separate images.`,
  },
  "raster-tiles": {
    title: msg`Picture cut into tiles`,
    description: (params, i18n) => {
      const tiles = count(params.tiles)
      return i18n._(msg({
        message: plural(tiles, {
          one: "# image on this page is a piece of a larger picture. It is extracted as a separate piece.",
          other: "# images on this page fit together into a larger picture. They are extracted as separate pieces.",
        }),
      }))
    },
    summary: msg`On these pages several images fit together into a larger picture. They are extracted as separate pieces.`,
  },
  "raster-occluded": {
    title: msg`Possibly partly covered image`,
    description: (params, i18n) => {
      const images = count(params.rasters)
      const covered = percent(count(params.coveredRatio), i18n)
      return i18n._(msg({
        message: plural(images, {
          one: `# image on this page may be partly covered by other content (up to ${covered} of it). If so, the extracted image also shows the covered part.`,
          other: `# images on this page may be partly covered by other content (up to ${covered} of one image). If so, the extracted images also show the covered parts.`,
        }),
      }))
    },
    summary: msg`On these pages images may be partly covered by other content. If so, the extracted images also show the covered parts.`,
  },
  "figure-render-holes": {
    title: msg`Figure with missing images`,
    description: (params, i18n) => {
      const images = count(params.rasters)
      return i18n._(msg({
        message: plural(images, {
          one: "# image that lies under a drawn figure on this page is not part of the figure, so the figure may show a gap.",
          other: "# images that lie under drawn figures on this page are not part of the figures, so the figures may show gaps.",
        }),
      }))
    },
    summary: msg`On these pages images that lie under drawn figures are not part of the figures, so the figures may show gaps.`,
  },
  "whole-page-figure": {
    title: msg`Full-page images`,
    description: (params, i18n) => {
      const pages = count(params.count)
      const total = count(params.total)
      const withText = count(params.liveTextOverlap)
      return sentences(
        i18n._(msg({
          message: plural(pages, {
            one: `# of ${total} pages is a single image that covers the page.`,
            other: `# of ${total} pages are a single image that covers the page.`,
          }),
        })),
        withText > 0 && i18n._(msg({
          message: plural(withText, {
            one: "# of them has text on top of the image.",
            other: "# of them have text on top of the image.",
          }),
        })),
      )
    },
  },
  "low-resolution-raster": {
    title: msg`Low-resolution images`,
    description: (params, i18n) => {
      const images = count(params.count)
      const total = count(params.total)
      const lowest = i18n.number(count(params.minDpi))
      return sentences(
        i18n._(msg({
          message: plural(images, {
            one: `# of ${total} images has a low resolution (the lowest has ${lowest} pixels per inch). It may look blurred when enlarged.`,
            other: `# of ${total} images have a low resolution (the lowest has ${lowest} pixels per inch). They may look blurred when enlarged.`,
          }),
        })),
        params.uniform === true && i18n._(msg`All images have the same resolution, which suggests the PDF was compressed.`),
      )
    },
  },
  "needs-convert-colorspace": {
    title: msg`Print colors converted`,
    description: (params, i18n) => {
      const images = count(params.count)
      return i18n._(msg({
        message: plural(images, {
          one: "# image uses print colors (CMYK or similar) and was converted for the screen. Its colors may look slightly different.",
          other: "# images use print colors (CMYK or similar) and were converted for the screen. Their colors may look slightly different.",
        }),
      }))
    },
  },
  "layered-artwork": {
    title: msg`Layered artwork`,
    description: (params, i18n) => {
      const images = count(params.count)
      return i18n._(msg({
        message: plural(images, {
          one: "# image uses transparency, blending or clipping. Extracted on its own, it may look different from the page.",
          other: "# images use transparency, blending or clipping. Extracted on their own, they may look different from the page.",
        }),
      }))
    },
  },
  "image-decode-failed": {
    title: msg`Images that could not be extracted`,
    description: (params, i18n) => {
      const lost = count(params.images) + count(params.figures)
      return i18n._(msg({
        message: plural(lost, {
          one: "# image or figure on this page could not be extracted and is missing.",
          other: "# images or figures on this page could not be extracted and are missing.",
        }),
      }))
    },
    summary: msg`On these pages images or figures could not be extracted and are missing.`,
  },
  "duplicate-images": {
    title: msg`Repeated images`,
    description: (params, i18n) => {
      const copies = count(params.duplicates)
      const extracted = count(params.extracted)
      return i18n._(msg({
        message: plural(copies, {
          one: `# of ${extracted} extracted images is a copy of an image on another page, such as a logo or a decoration.`,
          other: `# of ${extracted} extracted images are copies of images on other pages, such as logos or decorations.`,
        }),
      }))
    },
  },
  "page-geometry": {
    title: msg`Page size or orientation varies`,
    description: (params, i18n) => {
      const sized = count(params.size)
      const rotated = count(params.rotated)
      const boxed = count(params.boxes)
      const width = i18n.number(count(params.width))
      const height = i18n.number(count(params.height))
      return sentences(
        sized > 0 && i18n._(msg({
          message: plural(sized, {
            one: `# page has another size than the usual ${width} × ${height} pt.`,
            other: `# pages have another size than the usual ${width} × ${height} pt.`,
          }),
        })),
        rotated > 0 && i18n._(msg({
          message: plural(rotated, { one: "# page is rotated.", other: "# pages are rotated." }),
        })),
        // Bleed and slug alone are normal for a print export: named only when nothing else deviates.
        sized === 0 && rotated === 0 && i18n._(msg({
          message: plural(boxed, {
            one: "# page has a crop or trim box that differs from the full page.",
            other: "# pages have a crop or trim box that differs from the full page.",
          }),
        })),
      )
    },
  },
  "spreads-unmarked": {
    title: msg`Possible two-page spreads`,
    description: (params, i18n) => {
      const leads = items(params.leads)
      const pairs = leads.length
      const pages = listed(leads, i18n)
      return i18n._(msg({
        message: plural(pairs, {
          one: `# pair of facing pages looks like one picture across two pages (starting at page ${pages}). It is not marked as a spread.`,
          other: `# pairs of facing pages look like one picture across two pages (starting at pages ${pages}). They are not marked as spreads.`,
        }),
      }))
    },
  },
  "watermark-detected": {
    title: msg`Watermark`,
    description: (params, i18n) => {
      // Removal off: the rule reports where a stamp was found. Removal on: what was taken out.
      if ("pages" in params) {
        const pages = count(params.pages)
        return i18n._(msg({
          message: plural(pages, {
            one: "A repeated watermark text was found on # page. Watermark removal is off.",
            other: "A repeated watermark text was found on # pages. Watermark removal is off.",
          }),
        }))
      }
      const text = count(params.removedText)
      const image = count(params.removedImage)
      return sentences(
        text > 0 && i18n._(msg({
          message: plural(text, {
            one: "Watermark text was removed from # page.",
            other: "Watermark text was removed from # pages.",
          }),
        })),
        image > 0 && i18n._(msg({
          message: plural(image, {
            one: "A watermark was cleaned from the images of # page.",
            other: "A watermark was cleaned from the images of # pages.",
          }),
        })),
        i18n._(msg`Check that no faint decoration was removed with it.`),
      )
    },
  },
  "pdf-encrypted": {
    title: msg`Restricted PDF`,
    description: (params, i18n) => {
      const restricted = [
        params.copy === false && i18n._(msg`copying text`),
        params.accessibility === false && i18n._(msg`access for assistive tools`),
        params.print === false && i18n._(msg`printing`),
      ].filter((entry): entry is string => entry !== false)
      const restrictions = listed(restricted, i18n)
      return restricted.length > 0
        ? i18n._(msg`The PDF restricts ${restrictions}. The book was still extracted.`)
        : i18n._(msg`The PDF has restricted permissions. The book was still extracted.`)
    },
  },
  "optional-content": {
    title: msg`PDF layers`,
    description: (params, i18n) => {
      const layers = count(params.layers)
      const off = count(params.off)
      const names = listed(items(params.names), i18n)
      return sentences(
        names
          ? i18n._(msg({ message: plural(layers, { one: `The PDF has # layer (${names}).`, other: `The PDF has # layers (${names}).` }) }))
          : i18n._(msg({ message: plural(layers, { one: "The PDF has # layer.", other: "The PDF has # layers." }) })),
        off > 0 && i18n._(msg({
          message: plural(off, {
            one: "# layer is off by default and was not extracted.",
            other: "# layers are off by default and were not extracted.",
          }),
        })),
        off > 0
          ? i18n._(msg({
            message: plural(off, {
              one: "If it holds content you need, such as another language, get a PDF exported with that layer turned on.",
              other: "If they hold content you need, such as another language, get a PDF exported with those layers turned on.",
            }),
          }))
          : i18n._(msg`All of them were extracted.`),
      )
    },
  },
  "pdf-container": {
    title: msg`Form or portfolio PDF`,
    description: (params, i18n) => {
      const attachments = count(params.attachments)
      return sentences(
        params.portfolio === true && i18n._(msg`The PDF is a portfolio that holds other files. The book may be one of those files.`),
        params.form === "dynamic" && i18n._(msg`The PDF is a dynamic form. Its pages show a placeholder instead of the content.`),
        params.form === "static" && i18n._(msg`The PDF holds a form (XFA). Its pages may not show what the form contains.`),
        attachments > 0 && i18n._(msg({
          message: plural(attachments, {
            one: "# attached file was not extracted.",
            other: "# attached files were not extracted.",
          }),
        })),
      ) || i18n._(msg`The PDF is a form, a portfolio or has attached files.`)
    },
  },
  "book-scale": {
    title: msg`Large book`,
    description: (params, i18n) => {
      const pages = count(params.pages)
      const megapixels = i18n.number(count(params.megapixels))
      return i18n._(msg({
        message: plural(pages, {
          one: `The book has # page and about ${megapixels} megapixels of images. Runs take longer and cost more.`,
          other: `The book has # pages and about ${megapixels} megapixels of images. Runs take longer and cost more.`,
        }),
      }))
    },
  },
  "shape-flood": {
    title: msg`Very complex page`,
    description: (params, i18n) => {
      // Either count alone can put a page over the limit, so the other may be small or zero.
      const shapes = count(params.shapes)
      const rasters = count(params.rasters)
      return sentences(
        i18n._(msg({
          message: plural(shapes, { one: "This page has # drawing shape.", other: "This page has # drawing shapes." }),
        })),
        rasters > 0 && i18n._(msg({
          message: plural(rasters, { one: "It also has # image.", other: "It also has # images." }),
        })),
        i18n._(msg`Its figures may be extracted slowly or incompletely.`),
      )
    },
    summary: msg`These pages have very many drawing shapes or images. Their figures may be extracted slowly or incompletely.`,
  },
}

/** The values a control shows for what a recommendation can name. */
const SETTING_VALUES: Record<string, MessageDescriptor> = {
  off: msg`Off`,
  auto: msg`Auto`,
  all: msg`All`,
  true: msg`On`,
  false: msg`Off`,
}

export const RECOMMENDATION_MESSAGES: {
  /** The label the control shows on the Extract settings. */
  setting: Record<SettingKey, { label: MessageDescriptor; value: (value: string | boolean, i18n: I18n) => string }>
  /** A sentence, or null for "nothing to do". */
  action: Record<ActionName, ((params: Params, i18n: I18n) => string) | null>
} = {
  setting: {
    figure_extraction_mode: { label: msg`Figure Extraction`, value: controlValue },
    remove_watermarks: { label: msg`Remove Watermarks`, value: controlValue },
    "image_filters.segmentation": { label: msg`LLM image segmentation`, value: controlValue },
    editing_language: { label: msg`Editing Language`, value: (value, i18n) => displayName("language", String(value), i18n) },
  },
  action: {
    "get-text-pdf": (_params, i18n) => i18n._(msg`If you can, get a PDF exported from the original document, with real text.`),
    "figure-cleanup": (_params, i18n) => i18n._(msg`Check the figures on these pages and correct them by hand where needed.`),
    "mark-spreads": (_params, i18n) => i18n._(msg`Mark these pages as spreads in the spread review.`),
    "normalise-pages": (_params, i18n) => i18n._(msg`If pages look wrong, get a PDF whose pages all have the same size and orientation.`),
    "trim-page-range": (params, i18n) => {
      const start = count(params.start)
      const end = count(params.end)
      return i18n._(msg`Set the page range to ${start}–${end} to leave this page out.`)
    },
    none: null,
  },
}

function controlValue(value: string | boolean, i18n: I18n): string {
  const known = SETTING_VALUES[String(value)]
  return known ? i18n._(known) : String(value)
}

/** The finding's title and description. A kind this app does not know keeps its name and gets no sentence. */
export function describeSourceFinding(finding: Pick<SourceFinding, "kind" | "params">, i18n: I18n): SourceFindingText {
  const message = SOURCE_FINDING_MESSAGES[finding.kind] as SourceFindingMessage | undefined
  if (!message) return { title: finding.kind, description: "" }
  return { title: i18n._(message.title), description: message.description(finding.params, i18n) }
}

/** The heading of a row that gathers several findings of one kind: the kind's title, and its sentence for the pages together ("" when it has none). */
export function describeSourceFindingGroup(kind: SourceFindingKind, i18n: I18n): { title: string; summary: string } {
  const message = SOURCE_FINDING_MESSAGES[kind] as SourceFindingMessage | undefined
  if (!message) return { title: kind, summary: "" }
  return { title: i18n._(message.title), summary: message.summary ? i18n._(message.summary) : "" }
}

/** The recommendation in words, or null when there is nothing to do or this app does not know the setting or action. */
export function describeSourceRecommendation(recommendation: SourceRecommendation, i18n: I18n): SourceRecommendationText | null {
  if (recommendation.type === "setting") {
    const setting = RECOMMENDATION_MESSAGES.setting[recommendation.key] as (typeof RECOMMENDATION_MESSAGES.setting)[SettingKey] | undefined
    if (!setting) return null
    return {
      type: "setting",
      key: recommendation.key,
      label: i18n._(setting.label),
      value: recommendation.value === undefined ? null : setting.value(recommendation.value, i18n),
    }
  }
  const text = RECOMMENDATION_MESSAGES.action[recommendation.action]
  return text ? { type: "action", action: recommendation.action, text: text(recommendation.params ?? {}, i18n) } : null
}
