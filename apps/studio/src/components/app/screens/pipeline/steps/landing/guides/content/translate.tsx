import { Plural, Trans, useLingui } from "@lingui/react/macro"
import { languageName } from "../../../translate/languageName"
import { defineGuide, type Guide } from "../guide"
import { CopiesPicture, NumbersPicture, SignsPicture } from "../pictures/languages"

/** Up to this many languages are named; more are counted. */
const MOST_NAMED = 3

function AddedLanguages({ targets }: { targets: readonly string[] }) {
  const { i18n } = useLingui()
  const count = targets.length
  if (count > MOST_NAMED) return <Plural value={count} one="Adds # language" other="Adds # languages" />
  const names = new Intl.ListFormat(i18n.locale, { type: "conjunction" }).format(targets.map((code) => languageName(code, i18n.locale)))
  return <Trans>Adds {names}</Trans>
}

/** The languages the person added: the picture and the words follow the list. */
export function languagesGuide({ source, targets }: { source: string; targets: readonly string[] }): Guide<"added"> {
  return {
    id: "translate.languages",
    name: <Trans>Languages to add</Trans>,
    options: {
      added:
        targets.length > 0
          ? { title: <AddedLanguages targets={targets} />, text: <Trans>The whole book is translated. The original stays too.</Trans> }
          : { title: <Trans>Only the book's language</Trans>, text: <Trans>Pick a language to translate the whole book.</Trans> },
    },
    picture: () => <CopiesPicture source={source} targets={targets} />,
  }
}

export const numbersGuide = (on: boolean) =>
  defineGuide({
    id: "translate.numbers",
    name: <Trans>Numbers and dates</Trans>,
    options: {
      on: {
        title: <Trans>When on</Trans>,
        text: <Trans>Numbers and dates become words first, so the voice says them right. When off, it may say them wrong.</Trans>,
      },
    },
    picture: () => <NumbersPicture on={on} />,
  })

export const pictureTextGuide = defineGuide({
  id: "translate.pictures",
  name: <Trans>Text in pictures</Trans>,
  options: {
    picked: {
      title: <Trans>Pictures you pick</Trans>,
      text: <Trans>The words inside them are translated. Pictures you don't pick stay the same.</Trans>,
      goodFor: (
        <Trans>
          Good for <b>maps, signs and labeled drawings</b>
        </Trans>
      ),
    },
  },
  picture: () => <SignsPicture />,
})
