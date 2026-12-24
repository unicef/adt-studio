import { Trans } from "@lingui/react/macro"
import { defineGuide } from "../guide"
import { ActivitiesPicture, SplitPicture } from "../pictures/sectioning"

export const splitGuide = defineGuide({
  id: "sectioning.split",
  name: <Trans>How to split</Trans>,
  choice: true,
  options: {
    dynamic: {
      title: <Trans>By activity</Trans>,
      text: <Trans>Splits a page only when it mixes different kinds of exercise.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>schoolbooks with exercises</b>
        </Trans>
      ),
    },
    page: {
      title: <Trans>One part per page</Trans>,
      text: <Trans>Never splits a page. With Find activities on, mixed exercises on one page may not work.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>storybooks</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <SplitPicture whole={option === "page"} />,
})

export const activitiesGuide = (on: boolean) =>
  defineGuide({
    id: "sectioning.activities",
    name: <Trans>Find activities</Trans>,
    options: {
      on: {
        title: <Trans>When on</Trans>,
        text: <Trans>Readers can answer the exercises in the book. When off, they are only text to read.</Trans>,
        goodFor: (
          <Trans>
            Good for <b>schoolbooks and workbooks</b>
          </Trans>
        ),
      },
    },
    picture: () => <ActivitiesPicture on={on} />,
  })
