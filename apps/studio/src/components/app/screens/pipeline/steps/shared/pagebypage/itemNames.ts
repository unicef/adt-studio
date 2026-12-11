import { msg } from "@lingui/core/macro"
import type { I18n } from "@lingui/core"

/** "Text 26 of 27": an item named for people (its id goes in a tooltip). */
export function textName(i18n: I18n, index: number, count: number): string {
  return i18n._(msg`Text ${index} of ${count}`)
}

/** "Clip 3 of 5". */
export function clipName(i18n: I18n, index: number, count: number): string {
  return i18n._(msg`Clip ${index} of ${count}`)
}
