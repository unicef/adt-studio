import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"

/**
 * Facts a stage knows when its run finished with an empty output. The copy only states these (design
 * §2.4 / risk 5): it never claims a reason the data doesn't hold.
 */
export interface NothingFacts {
  /** Parts kept for the book (Sectioning). */
  parts: number
  /** Pages of the book. */
  pages: number
  /** Glossary: the amount option used ("Standard"). */
  amountLabel?: string
  /** Quizzes: "frequency" or "specific", and the pages per quiz. */
  quizMode?: "frequency" | "specific"
  pagesPerQuiz?: number
  /** Table of contents: "extract" (the book's headings) or "dynamic" (AI titles). */
  tocMode?: "extract" | "dynamic"
  /** Extract: the page range read. */
  range?: readonly [number, number]
  /** Image descriptions: pictures Extract kept. */
  keptPictures?: number
  /** Read aloud: languages it ran for. */
  languages?: number
}

/** Where the one action of a nothing-found outcome goes. `run` = the stage's own run button, relabelled. */
export type NothingAction = { kind: "run"; label: string } | { kind: "open"; stage: string; label: string }

export interface NothingFound {
  title: string
  body: string
  /** Line 1, right side of the slot: how much was read. */
  countLine: string
  /** The canvas headline and sub (Spotlight). */
  headline: string
  sub: string
  /** The solid Result card: "Result · 0 words". */
  zeroTag: string
  zeroTitle: string
  zeroBody: string
  /** What to change, in the stage's own setting names. */
  changes: string[]
  /** The setting tagged "Try this" (matched by `SettingsField suggest`). */
  suggest?: string
  action: NothingAction
  /** B: the tag on each input card ("read · 0 words picked"). */
  itemTag: string
}

/** Stages where "ran and found nothing" is a state (§5). Sign language never runs; 0 problems is a pass. */
export function hasNothingState(slug: string): boolean {
  return !["sign-language", "validation"].includes(slug)
}

export function useNothingFound() {
  const { t } = useLingui()
  return (slug: string, facts: NothingFacts): NothingFound | null => {
    const parts = facts.parts
    const partsText = t`${plural(parts, { one: "# part", other: "# parts" })}`
    const stage = getStageLabelI18n(slug)
    const sub = t`${stage} ran to the end. This is a result, not an error.`
    switch (slug) {
      case "extract": {
        const [from, to] = facts.range ?? [1, Math.max(1, facts.pages)]
        return {
          title: t`No text or pictures found`,
          body: t`Pages ${from}–${to} have nothing to keep.`,
          countLine: t`${plural(to - from + 1, { one: "# page read", other: "# pages read" })}`,
          headline: t`No text or pictures in pages ${from}–${to}.`,
          sub,
          zeroTag: t`Result · 0 pages`,
          zeroTitle: t`No pages were made`,
          zeroBody: t`Extract read every page in this range and found nothing to keep. Check the page range on the left, then read the PDF again.`,
          changes: [t`Page range`],
          suggest: "extract.range",
          action: { kind: "run", label: t`Read the PDF again` },
          itemTag: t`read · 0 parts`,
        }
      }
      case "sectioning":
        return {
          title: t`Nothing to split into parts`,
          body: t`${plural(facts.pages, { one: "The page has nothing to group.", other: "The # pages have nothing to group." })}`,
          countLine: t`${plural(facts.pages, { one: "# page read", other: "# pages read" })}`,
          headline: t`Nothing to split on ${plural(facts.pages, { one: "# page", other: "# pages" })}.`,
          sub,
          zeroTag: t`Result · 0 parts`,
          zeroTitle: t`No parts were made`,
          zeroBody: t`Sectioning groups the text and pictures Extract keeps on each page, and there were none to group. Check the pages in Extract.`,
          changes: [t`Extract`],
          action: { kind: "open", stage: "extract", label: t`Check pages in Extract` },
          itemTag: t`read · 0 parts`,
        }
      case "storyboard":
        return {
          title: t`No pages to build`,
          body: t`Every part is left out of the book.`,
          countLine: partsText,
          headline: t`No pages to build from ${partsText}.`,
          sub,
          zeroTag: t`Result · 0 pages`,
          zeroTitle: t`Every part is left out`,
          zeroBody: t`Bring a part back in Sectioning, then build again.`,
          changes: [t`Left-out parts`],
          action: { kind: "open", stage: "sectioning", label: t`Review left-out parts` },
          itemTag: t`left out`,
        }
      case "captions": {
        const kept = facts.keptPictures ?? 0
        return {
          title: t`No pictures to describe`,
          body:
            kept === 0
              ? t`Extract kept 0 pictures from this book.`
              : t`${plural(kept, { one: "# picture was looked at and got no description.", other: "# pictures were looked at and got no description." })}`,
          countLine: t`${plural(facts.pages, { one: "# page read", other: "# pages read" })}`,
          headline: t`No pictures to describe in ${plural(facts.pages, { one: "# page", other: "# pages" })}.`,
          sub,
          zeroTag: t`Result · 0 descriptions`,
          zeroTitle: t`No descriptions were written`,
          zeroBody: t`Pictures Extract left out are not described. Review them in Extract.`,
          changes: [t`Left-out pictures in Extract`],
          action: { kind: "open", stage: "extract", label: t`Review left-out pictures` },
          itemTag: t`read · 0 pictures`,
        }
      }
      case "quizzes": {
        const k = facts.pagesPerQuiz ?? 0
        return {
          title: t`No quizzes were written`,
          body:
            facts.quizMode === "specific"
              ? t`With "Specific pages", no page is picked.`
              : k > 0 && facts.pages < k
                ? t`One quiz every ${k} pages needs at least ${k} pages.`
                : t`${partsText} were read with one quiz every ${k} pages.`,
          countLine: t`${partsText} read`,
          headline: t`No quizzes written from ${partsText}.`,
          sub,
          zeroTag: t`Result · 0 quizzes`,
          zeroTitle: t`No quizzes were written`,
          zeroBody: t`Change how quizzes are added, or add one yourself.`,
          changes: [t`How to add quizzes`],
          suggest: "quizzes.mode",
          action: { kind: "run", label: t`Create quizzes` },
          itemTag: t`read · 0 quizzes`,
        }
      }
      case "glossary": {
        const amount = facts.amountLabel ?? t`Standard`
        return {
          title: t`No hard words found`,
          body: t`With ${amount}, only words a young reader may not know are kept. All ${partsText} were read.`,
          countLine: t`${plural(parts, { one: "# of # part read", other: "# of # parts read" })}`,
          headline: t`No hard words found in ${partsText}.`,
          sub,
          zeroTag: t`Result · 0 words`,
          zeroTitle: t`No words were picked`,
          zeroBody: t`With ${amount}, the AI keeps only words a young reader may not know.`,
          changes: [t`Pick Comprehensive to include every important idea and word.`, t`Add your own terms. They are always in the glossary.`],
          suggest: "glossary.amount",
          action: { kind: "run", label: t`Build again` },
          itemTag: t`read · 0 words picked`,
        }
      }
      case "toc":
        return {
          title: t`No headings found`,
          body: facts.tocMode === "dynamic" ? t`The AI wrote no titles for the ${partsText}.` : t`"Use the book's headings" found none in ${partsText}.`,
          countLine: t`${partsText} read`,
          headline: t`No headings found in ${partsText}.`,
          sub,
          zeroTag: t`Result · 0 entries`,
          zeroTitle: t`No contents entries`,
          zeroBody: facts.tocMode === "dynamic" ? t`Use the book's own headings instead, or add entries yourself.` : t`Let the AI write a short title for each part instead.`,
          changes: [t`Contents style`],
          suggest: "toc.mode",
          action: { kind: "run", label: t`Create contents` },
          itemTag: t`read · 0 headings`,
        }
      case "easy-read":
        return {
          title: t`No text to simplify`,
          body: t`It read ${partsText} and made no Easy Read text.`,
          countLine: t`${partsText} read`,
          headline: t`No Easy Read text from ${partsText}.`,
          sub,
          zeroTag: t`Result · 0 blocks`,
          zeroTitle: t`No text was simplified`,
          zeroBody: t`Easy Read works on the text Storyboard places on each page.`,
          changes: [t`Storyboard`],
          action: { kind: "open", stage: "storyboard", label: t`Open Storyboard` },
          itemTag: t`read · 0 blocks`,
        }
      case "translate":
        return {
          title: t`Nothing to translate`,
          body: t`The built pages have no text in the book's text list.`,
          countLine: t`${partsText} read`,
          headline: t`Nothing to translate in ${partsText}.`,
          sub,
          zeroTag: t`Result · 0 texts`,
          zeroTitle: t`No texts to translate`,
          zeroBody: t`Languages translates the text Storyboard places on each page.`,
          changes: [t`Storyboard`],
          action: { kind: "open", stage: "storyboard", label: t`Open Storyboard` },
          itemTag: t`read · 0 texts`,
        }
      case "speech":
        return {
          title: t`No text to read aloud`,
          body: t`No clips were made. Read aloud speaks the texts Languages prepares.`,
          countLine: t`${partsText} read`,
          headline: t`No clips recorded from ${partsText}.`,
          sub,
          zeroTag: t`Result · 0 clips`,
          zeroTitle: t`No clips were recorded`,
          zeroBody: t`Check that Languages has texts for each language you picked.`,
          changes: [t`Languages`],
          action: { kind: "open", stage: "translate", label: t`Open Languages` },
          itemTag: t`read · 0 clips`,
        }
      default:
        return null
    }
  }
}
