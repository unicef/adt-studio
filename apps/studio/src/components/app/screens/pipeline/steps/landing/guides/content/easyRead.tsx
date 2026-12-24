import { Trans } from "@lingui/react/macro"
import { defineGuide } from "../guide"
import { SimplifiedPicture } from "../pictures/easyRead"

export const simplifiedGuide = defineGuide({
  id: "easy-read.instructions",
  name: <Trans>How the text is simplified</Trans>,
  options: {
    change: {
      title: <Trans>With your change</Trans>,
      text: <Trans>The AI writes short, simple sentences. Change its instructions to say what to keep or avoid.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>keeping science or local words</b>
        </Trans>
      ),
    },
  },
  picture: () => <SimplifiedPicture />,
})
