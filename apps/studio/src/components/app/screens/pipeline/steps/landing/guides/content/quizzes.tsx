import { Plural, Trans } from "@lingui/react/macro"
import { defineGuide, type Guide } from "../guide"
import { OftenPicture, PlacePicture } from "../pictures/quizzes"

export const placeGuide = defineGuide({
  id: "quizzes.place",
  name: <Trans>Where they go</Trans>,
  choice: true,
  options: {
    frequency: {
      title: <Trans>Every few pages</Trans>,
      text: <Trans>Quizzes appear all through the book, evenly spaced.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>checking the whole book</b>
        </Trans>
      ),
    },
    specific: {
      title: <Trans>Pages I pick</Trans>,
      text: <Trans>One quiz about the pages you pick, placed where you choose.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>one important part of the book</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <PlacePicture picked={option === "specific"} />,
})

/** The example book's length, used until the real one is known. */
const EXAMPLE_PAGES = 20

/** How many pages each quiz covers: the picture and the words follow the number. */
export function oftenGuide({ every, pageCount }: { every: number; pageCount: number }): Guide<"every"> {
  const pages = pageCount || EXAMPLE_PAGES
  const atEnd = every >= pages
  const quizzes = Math.ceil(pages / every)
  return {
    id: "quizzes.often",
    name: <Trans>How often</Trans>,
    options: {
      every: {
        title: atEnd ? <Trans>At the end of the book</Trans> : every === 1 ? <Trans>After every page</Trans> : <Plural value={every} one="Every # page" other="Every # pages" />,
        text: atEnd ? (
          <Plural value={pages} one="A book with # page gets one quiz, at the end." other="A book with # pages gets one quiz, at the end." />
        ) : (
          <Trans>
            <Plural value={pages} one="A book with # page" other="A book with # pages" /> gets <Plural value={quizzes} one="about # quiz" other="about # quizzes" />.
          </Trans>
        ),
        goodFor:
          every < 3 ? (
            <Trans>
              Good for <b>a lot of practice</b>
            </Trans>
          ) : every < 10 ? (
            <Trans>
              Good for <b>regular checks</b>
            </Trans>
          ) : (
            <Trans>
              Good for <b>a few big checks</b>
            </Trans>
          ),
      },
    },
    picture: () => <OftenPicture every={every} pages={pages} />,
  }
}
