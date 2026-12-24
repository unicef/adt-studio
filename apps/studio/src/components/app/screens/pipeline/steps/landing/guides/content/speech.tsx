import { Trans } from "@lingui/react/macro"
import { defineGuide } from "../guide"
import { HighlightPicture } from "../pictures/readAloud"

export const highlightingGuide = defineGuide({
  id: "speech.highlighting",
  name: <Trans>Highlighting</Trans>,
  choice: true,
  options: {
    sentence: {
      title: <Trans>Per sentence</Trans>,
      text: <Trans>The whole sentence lights up while it is read.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>getting the audio sooner</b>
        </Trans>
      ),
    },
    word: {
      title: <Trans>Per word</Trans>,
      text: <Trans>Each word lights up as it is read. Takes a little longer to create.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>following along word by word</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <HighlightPicture word={option === "word"} />,
})
