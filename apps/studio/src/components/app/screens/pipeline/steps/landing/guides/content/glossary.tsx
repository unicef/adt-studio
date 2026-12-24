import { Trans } from "@lingui/react/macro"
import { defineGuide } from "../guide"
import { AmountPicture, OwnWordPicture, WordsNotePicture } from "../pictures/glossary"

export const amountGuide = defineGuide({
  id: "glossary.amount",
  name: <Trans>How many words?</Trans>,
  choice: true,
  options: {
    concise: {
      title: <Trans>Concise</Trans>,
      text: <Trans>Only the most important words, often about one a page.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>the key ideas only</b>
        </Trans>
      ),
    },
    standard: {
      title: <Trans>Standard</Trans>,
      text: <Trans>The main ideas and the technical words.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>most schoolbooks</b>
        </Trans>
      ),
    },
    comprehensive: {
      title: <Trans>Comprehensive</Trans>,
      text: <Trans>Every important idea and name, places too.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>books with many new words</b>
        </Trans>
      ),
    },
  },
  picture: (option) => <AmountPicture amount={option} />,
})

export const ownWordsGuide = defineGuide({
  id: "glossary.words",
  name: <Trans>Words that must be in it</Trans>,
  options: {
    word: {
      title: <Trans>With your word</Trans>,
      text: <Trans>Your word always gets in, even if you build the glossary again.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>words your class must learn</b>
        </Trans>
      ),
    },
  },
  picture: () => <OwnWordPicture />,
})

export const glossaryNoteGuide = defineGuide({
  id: "glossary.note",
  name: <Trans>Notes for the AI</Trans>,
  options: {
    note: {
      title: <Trans>With a note</Trans>,
      text: <Trans>The AI follows your note when it picks the words.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>leaving out names or easy words</b>
        </Trans>
      ),
    },
  },
  picture: () => <WordsNotePicture />,
})
