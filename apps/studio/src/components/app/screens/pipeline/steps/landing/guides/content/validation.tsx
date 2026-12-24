import { Trans } from "@lingui/react/macro"
import { defineGuide } from "../guide"
import { CheckPicture } from "../pictures/accessibility"

/** What the check looks at. Each row is a rule group the assessment runs. */
export const checksGuide = defineGuide({
  id: "validation.checks",
  name: <Trans>What is checked</Trans>,
  options: {
    pictures: {
      title: <Trans>Picture descriptions</Trans>,
      text: <Trans>Every picture that matters has a description.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>readers who can't see the picture</b>
        </Trans>
      ),
    },
    contrast: {
      title: <Trans>Color contrast</Trans>,
      text: <Trans>Text stands out from what is behind it.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>readers with low vision</b>
        </Trans>
      ),
    },
    headings: {
      title: <Trans>Headings</Trans>,
      text: <Trans>Heading levels never skip a step: 1, then 2, then 3.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>jumping between headings</b>
        </Trans>
      ),
    },
    regions: {
      title: <Trans>Page regions</Trans>,
      text: <Trans>Everything sits inside a named area of the page.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>skipping straight to the content</b>
        </Trans>
      ),
    },
    language: {
      title: <Trans>Page language</Trans>,
      text: <Trans>Each page says which language it is in.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>a voice with the right accent</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <CheckPicture check={option} />,
})

export const CHECKS = Object.keys(checksGuide.options) as (keyof typeof checksGuide.options)[]
