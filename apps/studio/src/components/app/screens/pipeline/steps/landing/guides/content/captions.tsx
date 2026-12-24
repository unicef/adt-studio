import { Trans } from "@lingui/react/macro"
import { defineGuide } from "../guide"
import { DescriptionNotePicture, LevelPicture } from "../pictures/captions"

export const levelGuide = defineGuide({
  id: "captions.level",
  name: <Trans>Reading level</Trans>,
  choice: true,
  options: {
    early: {
      title: <Trans>Early</Trans>,
      text: <Trans>Short, simple sentences.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>kindergarten to 5th grade</b>
        </Trans>
      ),
    },
    middle: {
      title: <Trans>Middle</Trans>,
      text: <Trans>Clear sentences with more detail.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>middle and high school</b>
        </Trans>
      ),
    },
    advanced: {
      title: <Trans>Advanced</Trans>,
      text: <Trans>Full, technical descriptions.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>college and adult readers</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <LevelPicture level={option} />,
})

export const captionsNoteGuide = defineGuide({
  id: "captions.note",
  name: <Trans>Notes for the AI</Trans>,
  options: {
    note: {
      title: <Trans>With a note</Trans>,
      text: <Trans>The AI follows your note in every description. Without one, it goes by the picture, its page and the book's summary.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>names, tone and words to use</b>
        </Trans>
      ),
    },
  },
  picture: () => <DescriptionNotePicture />,
})
