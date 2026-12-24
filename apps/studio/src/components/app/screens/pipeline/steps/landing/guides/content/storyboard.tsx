import { Trans } from "@lingui/react/macro"
import { defineGuide } from "../guide"
import { LayoutPicture } from "../pictures/storyboard"

/** One guide per layout of the menu (`LAYOUTS`), in the same order and with the same names. */
export const layoutGuide = defineGuide({
  id: "storyboard.layout",
  name: <Trans>Layout</Trans>,
  choice: true,
  options: {
    llm: {
      ai: true,
      title: <Trans>AI generated</Trans>,
      text: <Trans>AI lays out each page to match the original book.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>books with a strong design</b>
        </Trans>
      ),
    },
    "llm-overlay": {
      ai: true,
      title: <Trans>AI overlay</Trans>,
      text: <Trans>A large picture with the text on top of it.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>picture books with little text</b>
        </Trans>
      ),
    },
    one_column: {
      title: <Trans>One column</Trans>,
      text: <Trans>Title, picture and text in one column.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>any book, kept simple</b>
        </Trans>
      ),
    },
    two_column: {
      title: <Trans>Two column</Trans>,
      text: <Trans>Text in two columns, with the picture at the top of the first.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>longer texts</b>
        </Trans>
      ),
    },
    two_column_story: {
      title: <Trans>Two column story</Trans>,
      text: <Trans>The picture on one side and the story on the other.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>a picture on every page</b>
        </Trans>
      ),
    },
    fixed_layout: {
      title: <Trans>Fixed layout</Trans>,
      text: <Trans>Each page looks exactly like the PDF. Easy Read and added languages may not work well.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>matching the printed book</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <LayoutPicture layout={option} />,
})

export type LayoutId = keyof typeof layoutGuide.options

export const isLayoutId = (id: string): id is LayoutId => Object.hasOwn(layoutGuide.options, id)
