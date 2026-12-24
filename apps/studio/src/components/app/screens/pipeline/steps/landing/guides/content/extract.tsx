import { Plural, Trans } from "@lingui/react/macro"
import { defineGuide, type Guide } from "../guide"
import { FiguresPicture, GroupingPicture, PagesPicture, WatermarkPicture } from "../pictures/extract"

/** Which pages are read: the picture and the words follow the slider. A part book's pages are fixed, so it gets no advice. */
export function pagesGuide({ range, total, fixed }: { range: readonly [number, number]; total: number; fixed: boolean }): Guide<"range"> {
  const [from, to] = range
  const all = from <= 1 && to >= total
  return {
    id: "extract.pages",
    name: <Trans>Pages to read</Trans>,
    options: {
      range: {
        title: all ? <Plural value={total} one="The one page" other="All # pages" /> : from === to ? <Trans>Page {from}</Trans> : <Trans>Pages {from}–{to}</Trans>,
        text: all ? <Trans>Reads the whole PDF.</Trans> : <Trans>Reads only these pages and skips the rest.</Trans>,
        goodFor: fixed ? undefined : all ? (
          <Trans>
            Good for <b>making the full book</b>
          </Trans>
        ) : (
          <Trans>
            Good for <b>a quick try before the full book</b>
          </Trans>
        ),
      },
    },
    picture: () => <PagesPicture range={range} total={total} />,
  }
}

export const groupingGuide = defineGuide({
  id: "extract.grouping",
  name: <Trans>Page grouping</Trans>,
  choice: true,
  options: {
    single: {
      title: <Trans>Single</Trans>,
      text: <Trans>Each PDF page stays on its own.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>PDFs where pages stand alone</b>
        </Trans>
      ),
    },
    spread: {
      title: <Trans>Spread</Trans>,
      text: <Trans>Joins facing pages, like 2 and 3. The first page stays alone.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>printed books with facing pages</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <GroupingPicture spread={option === "spread"} />,
})

export const figuresGuide = defineGuide({
  id: "extract.figures",
  name: <Trans>Charts and figures</Trans>,
  choice: true,
  options: {
    off: {
      title: <Trans>Text only</Trans>,
      text: <Trans>Words on charts become text, so they can be read aloud and translated.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>translating words on charts</b>
        </Trans>
      ),
    },
    auto: {
      title: <Trans>Auto</Trans>,
      text: <Trans>Charts stay whole, as pictures. Text in colored boxes becomes normal text.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>schoolbooks with charts</b>
        </Trans>
      ),
    },
    all: {
      title: <Trans>All</Trans>,
      text: <Trans>Charts and colored boxes all stay pictures, with their words inside.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>boxes you want kept as designed</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <FiguresPicture mode={option} />,
})

export const watermarksGuide = (on: boolean) =>
  defineGuide({
    id: "extract.watermarks",
    name: <Trans>Remove watermarks</Trans>,
    options: {
      on: {
        title: <Trans>When on</Trans>,
        text: <Trans>Takes out words stamped across every page.</Trans>,
        goodFor: (
          <Trans>
            Good for <b>samples and review copies</b>
          </Trans>
        ),
      },
    },
    picture: () => <WatermarkPicture on={on} />,
  })
