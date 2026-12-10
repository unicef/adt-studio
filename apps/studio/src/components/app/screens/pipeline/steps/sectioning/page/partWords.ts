import { useMemo } from "react"
import { useLingui } from "@lingui/react/macro"
import { plural } from "@lingui/core/macro"
import { getPartKindLabel } from "@/lib/section-constants"
import { pageNumbersOf } from "../../shared/list/pageJump"
import type { BlockKind, SuggestedFix } from "./partModel"
import type { SaveConsequences } from "./saveModel"

/** An unknown technical key, readable: "fill_in_blank" → "Fill in blank". */
const humanize = (key: string) => {
  const spaced = key.replace(/[_-]+/g, " ").trim()
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/**
 * The words of the Sectioning stage (design §1.1): part, kind, in the book / left out, block, picture, split / join,
 * "Pages 4–5". Every string the stage shows about a part goes through here, so the grid, the rail and the three page
 * views say the same thing.
 */
export function usePartWords() {
  const { t, i18n } = useLingui()
  return useMemo(
    () => ({
      /** "Chapter opener" — re-read per render so a language switch shows at once. */
      kind: (key: string) => getPartKindLabel(key),
      /** "Pages 4–5" / "Page 1". */
      page: (page: { pageId: string; pageNumber: number }) => {
        const numbers = pageNumbersOf(page)
        const first = numbers[0]
        const last = numbers[numbers.length - 1]
        return numbers.length > 1 ? t`Pages ${first}–${last}` : t`Page ${page.pageNumber}`
      },
      /** "pages 4–5" / "page 1", inside a sentence. */
      pageInText: (page: { pageId: string; pageNumber: number }) => {
        const numbers = pageNumbersOf(page)
        const first = numbers[0]
        const last = numbers[numbers.length - 1]
        return numbers.length > 1 ? t`pages ${first}–${last}` : t`page ${page.pageNumber}`
      },
      /** What a save costs later stages (SF01): "Storyboard will need to be built again · 14 image descriptions will be cleared". */
      consequences: (cost: SaveConsequences) =>
        [
          cost.storyboard ? t`Storyboard will need to be built again` : null,
          cost.descriptions > 0 ? t`${plural(cost.descriptions, { one: "# image description will be cleared", other: "# image descriptions will be cleared" })}` : null,
        ].filter((line): line is string => !!line),
      /** Undo, named for what it brings back (SF01). */
      undoRestores: t`Undo restores the parts`,
      /** The half the one-step fix puts in the book: "the title page" / "the picture" / "the second half". */
      half: (half: SuggestedFix["half"]) => (half === "title" ? t`the title page` : half === "picture" ? t`the picture` : t`the second half`),
      parts: (count: number) => t`${plural(count, { one: "# part", other: "# parts" })}`,
      lines: (count: number) => t`${plural(count, { one: "# line of text", other: "# lines of text" })}`,
      linesShort: (count: number) => t`${plural(count, { one: "# line", other: "# lines" })}`,
      pictures: (count: number) => t`${plural(count, { one: "# picture", other: "# pictures" })}`,
      /** "40 lines of text · 1 picture" (only what is there). */
      contents: (lines: number, pictures: number) => {
        const words = [lines > 0 ? t`${plural(lines, { one: "# line of text", other: "# lines of text" })}` : null, pictures > 0 ? t`${plural(pictures, { one: "# picture", other: "# pictures" })}` : null].filter(Boolean)
        return words.length > 0 ? words.join(" · ") : t`Nothing to read`
      },
      block: (kind: BlockKind) => {
        switch (kind) {
          case "heading":
            return t`Heading`
          case "verse":
            return t`Verse`
          case "list":
            return t`List`
          case "table":
            return t`Table`
          case "box":
            return t`Box`
          case "picture":
            return t`Picture`
          // Short enough for the block list's word column at 1024 (NF06).
          case "picture-text":
            return t`Picture, text`
          case "page-number":
            return t`Page number`
          default:
            return t`Text`
        }
      },
      /** A role in "Edit text and roles" (design §1.2, SF15), never the technical key. */
      role: (key: string) => {
        switch (key) {
          case "text":
          case "paragraph":
            return t`Text`
          case "heading":
          case "section_heading":
            return t`Heading`
          case "chapter_title":
            return t`Chapter title`
          case "title":
          case "book_title":
            return t`Title`
          case "book_metadata":
            return t`Book details`
          case "page_number":
            return t`Page number`
          case "caption":
            return t`Caption`
          case "image":
            return t`Picture`
          case "quote":
            return t`Quote`
          case "math":
            return t`Math`
          case "label":
            return t`Label`
          case "list_item":
            return t`List item`
          default:
            return humanize(key)
        }
      },
      /** A block's structure in "Edit text and roles". */
      structure: (key: string) => {
        if (key.startsWith("activity")) return t`Activity`
        switch (key) {
          case "group":
          case "paragraph":
            return t`Text`
          case "heading":
            return t`Heading`
          case "preformatted":
            return t`Verse`
          case "list":
            return t`List`
          case "table":
            return t`Table`
          case "panel":
            return t`Box`
          case "sidebar":
            return t`Side box`
          case "image_group":
            return t`Picture with text`
          default:
            return humanize(key)
        }
      },
      inBook: t`In the book`,
      leftOut: t`Left out`,
      notInBook: t`Not in the book`,
      storyboardPage: (n: number) => t`Storyboard page ${n}`,
      /** The one sentence that says what the stage does (design §1.1). */
      about: t`Sectioning cuts each page into parts. Each part becomes one page of the Storyboard, and its kind picks the layout.`,
    }),
    [t, i18n.locale],
  )
}

export type PartWords = ReturnType<typeof usePartWords>
