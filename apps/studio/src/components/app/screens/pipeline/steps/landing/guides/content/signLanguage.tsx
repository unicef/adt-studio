import { Trans } from "@lingui/react/macro"
import { defineGuide } from "../guide"
import { VideosPicture } from "../pictures/signLanguage"

export const videosGuide = defineGuide({
  id: "sign-language.videos",
  name: <Trans>Videos</Trans>,
  options: {
    videos: {
      title: <Trans>One video for each part</Trans>,
      text: <Trans>Add many at once. Each video plays on the part of the book you match it to.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>deaf readers who sign</b>
        </Trans>
      ),
    },
  },
  picture: () => <VideosPicture />,
})
