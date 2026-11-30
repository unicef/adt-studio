import { useLingui } from "@lingui/react/macro"
import {
  READER_ICON_PX,
  READER_ICON_PX_MAX,
  READER_ICON_PX_MIN,
  READER_TEXT_PERCENT,
  READER_TEXT_PERCENT_MAX,
  READER_TEXT_PERCENT_MIN,
} from "@adt/types"
import type { ReaderUiDraft } from "../hooks/use-reader-ui-draft"
import type { SizeScale } from "../lib/size-value"
import { Field } from "./LayoutControls"
import { SizeCombobox } from "./SizeCombobox"

const TEXT_SCALE: SizeScale = { presets: READER_TEXT_PERCENT, unit: "%", min: READER_TEXT_PERCENT_MIN, max: READER_TEXT_PERCENT_MAX }
const ICON_SCALE: SizeScale = { presets: READER_ICON_PX, unit: "px", min: READER_ICON_PX_MIN, max: READER_ICON_PX_MAX }

export function TextSizeField({ draft }: { draft: ReaderUiDraft }) {
  const { t } = useLingui()
  return (
    <Field label={t`Text size`} hint={t`Pick a size or type your own, e.g. 110%. For the menus and panels; the book pages keep their own size.`}>
      <SizeCombobox label={t`Text size`} value={draft.value.text_size} scale={TEXT_SCALE} onChange={draft.setTextSize} />
    </Field>
  )
}

export function IconSizeField({ draft }: { draft: ReaderUiDraft }) {
  const { t } = useLingui()
  return (
    <Field
      label={t`Icon size`}
      hint={draft.value.features?.locked?.includes("iconSize") ? t`Readers always see this size.` : t`Readers start with this size and can still change it in Settings.`}
    >
      <SizeCombobox label={t`Icon size`} value={draft.value.icon_size} scale={ICON_SCALE} onChange={draft.setIconSize} />
    </Field>
  )
}
