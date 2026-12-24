import { Trans } from "@lingui/react/macro"
import { defineGuide } from "../guide"
import { TitlesPicture } from "../pictures/contents"

export const titlesGuide = defineGuide({
  id: "toc.titles",
  name: <Trans>Titles</Trans>,
  choice: true,
  options: {
    extract: {
      title: <Trans>Book's headings</Trans>,
      text: <Trans>Keeps the headings as they are in the book.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>books with clear headings</b>
        </Trans>
      ),
    },
    dynamic: {
      title: <Trans>Written by AI</Trans>,
      text: <Trans>AI turns each heading into a short, clear title.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>long or unclear headings</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <TitlesPicture written={option === "dynamic"} />,
})
