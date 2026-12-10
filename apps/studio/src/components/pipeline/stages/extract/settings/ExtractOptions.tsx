import type { ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import {
  NumberRow,
  OpenRow,
  RangeRow,
  SettingsGroup,
  SettingsGroups,
  SettingsRow,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { STEP_SETTINGS_ANCHORS } from "@/components/app/screens/pipeline/settings/searchIndex"
import { EditingLanguageControl } from "./EditingLanguageControl"

export interface ExtractOptionValues {
  minSide: string
  maxSide: string
  minStddev: string
  meaningfulness: boolean
  cropping: boolean
  segmentation: boolean
  segmentationMinSide: string
  editingLanguage: string
}

export interface ExtractInstructionRow {
  tab: string
  label: string
  help: string
  pill: ReactNode
}

/** Extract's options level: Pictures, Language, then the AI instructions. */
export function ExtractOptions({
  values,
  onChange,
  instructions,
}: {
  values: ExtractOptionValues
  /** Sets fields; the caller marks the matching config keys dirty. */
  onChange: (patch: Partial<ExtractOptionValues>) => void
  instructions: ExtractInstructionRow[]
}) {
  const { t } = useLingui()
  const A = STEP_SETTINGS_ANCHORS
  return (
    <SettingsGroups>
      <SettingsGroup id={A.extractImageFilters} title={t`Pictures`}>
        <RangeRow
          id={A.extractImageSize}
          label={t`Picture size to keep`}
          help={t`Pictures smaller or larger than this are left out.`}
          from={values.minSide}
          to={values.maxSide}
          onFromChange={(value) => onChange({ minSide: value })}
          onToChange={(value) => onChange({ maxSide: value })}
          fromLabel={t`Smallest picture size`}
          toLabel={t`Largest picture size`}
          fromPlaceholder={t`None`}
          toPlaceholder={t`None`}
          unit={t`px`}
        />
        <NumberRow
          id={A.extractMinComplexity}
          label={t`Skip simple pictures`}
          help={t`Higher leaves out more plain or blank pictures.`}
          value={values.minStddev}
          onChange={(value) => onChange({ minStddev: value })}
          step={0.1}
          placeholder="2"
        />
        <SwitchRow
          id={A.extractMeaningfulness}
          label={t`Leave out decorative pictures`}
          help={t`The AI keeps only pictures that teach something.`}
          checked={values.meaningfulness}
          onCheckedChange={(value) => onChange({ meaningfulness: value })}
        />
        <SwitchRow
          id={A.extractCropping}
          label={t`Trim picture edges`}
          help={t`The AI crops stray text and empty space around each picture.`}
          checked={values.cropping}
          onCheckedChange={(value) => onChange({ cropping: value })}
        />
        <SwitchRow
          id={A.extractSegmentation}
          label={t`Split combined pictures`}
          help={t`The AI splits an image that holds several photos. Needs GPT-5.2 or newer.`}
          checked={values.segmentation}
          onCheckedChange={(value) => onChange({ segmentation: value })}
        />
        <NumberRow
          id={A.extractSegmentationMinSide}
          label={t`Smallest picture to split`}
          help={t`Pictures smaller than this are never split.`}
          value={values.segmentationMinSide}
          onChange={(value) => onChange({ segmentationMinSide: value })}
          placeholder={t`None`}
        />
      </SettingsGroup>

      {/* The picker's list opens in place (not in a portal): let it spill out of the card. */}
      <div className="contents [&>section>div:last-child]:overflow-visible">
        <SettingsGroup title={t`Language`}>
          <SettingsRow
            id={A.extractEditingLanguage}
            label={t`Language for editing`}
            help={t`Leave as is to use the book's language.`}
            control={
              <EditingLanguageControl
                value={values.editingLanguage}
                onChange={(code) => onChange({ editingLanguage: code })}
                label={t`Language for editing`}
              />
            }
          />
        </SettingsGroup>
      </div>

      <SettingsGroup title={t`AI instructions`} note={t`What the AI is told at each part`}>
        {instructions.map((row) => (
          <OpenRow key={row.tab} tab={row.tab} label={row.label} help={row.help} pill={row.pill} />
        ))}
      </SettingsGroup>
    </SettingsGroups>
  )
}
