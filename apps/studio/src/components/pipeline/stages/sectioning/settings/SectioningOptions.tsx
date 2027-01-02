import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import type { PromptDraft } from "@/components/pipeline/components/PromptViewer"
import {
  NumberRow,
  OpenRow,
  SettingsGroup,
  SettingsGroups,
  SettingsRow,
  StatusPill,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { InstructionPill } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"

export type SectioningMode = "dynamic" | "page"

export interface SectioningOptionsProps {
  bookLabel: string
  mode: string
  onModeChange: (mode: SectioningMode) => void
  generateActivities: boolean
  onGenerateActivitiesChange: (value: boolean) => void
  /** The book has activity section types; without them the switch has nothing to turn off. */
  hasActivityTypes: boolean
  maxRefinements: string
  onMaxRefinementsChange: (value: string) => void
  sectionTypeCount: number
  boxTypeCount: number
  textTypeCount: number
  textTypesLeftOut: number
  /** The sectioning model; the review instruction shares it. */
  model: string
  /** The instruction Sectioning runs: the book may point at one of its own. */
  mainPrompt: { name: string; enabled: boolean }
  sectioningDraft?: PromptDraft | null
  refinementDraft: PromptDraft | null
}

/** Sectioning options level: Pages · Types the AI can use · AI instructions. */
export function SectioningOptions({
  bookLabel,
  mode,
  onModeChange,
  generateActivities,
  onGenerateActivitiesChange,
  hasActivityTypes,
  maxRefinements,
  onMaxRefinementsChange,
  sectionTypeCount,
  boxTypeCount,
  textTypeCount,
  textTypesLeftOut,
  model,
  mainPrompt,
  sectioningDraft,
  refinementDraft,
}: SectioningOptionsProps) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const typeCount = (count: number) => t`${plural(count, { one: "# type", other: "# types" })}`

  return (
    <SettingsGroups>
      <SettingsGroup title={t`Pages`}>
        {!dialog?.hasChoices && (
          <SettingsRow
            label={t`How to split pages`}
            help={t`Smart keeps a page whole unless it mixes different activities.`}
            control={(ids) => (
              <SegmentedControl<SectioningMode>
                value={mode === "page" ? "page" : "dynamic"}
                options={[
                  { value: "dynamic", label: t`Smart` },
                  { value: "page", label: t`One section per page` },
                ]}
                onValueChange={onModeChange}
                color={dialog?.hex}
                ariaLabelledBy={ids.labelId}
                // Kit look: 36px tall, 13px labels on one line, equal halves so the slider lines up.
                className="grid h-9 grid-cols-2 [&>button]:px-3 [&>button]:text-[13px] [&>button]:whitespace-nowrap"
              />
            )}
          />
        )}
        {!dialog?.hasChoices && (
          <SwitchRow
            label={t`Find activities`}
            help={
              hasActivityTypes
                ? t`Turn off to treat activity pages as plain sections.`
                : t`This book has no activity types to find.`
            }
            checked={generateActivities}
            onCheckedChange={onGenerateActivitiesChange}
            disabled={!hasActivityTypes}
          />
        )}
        <NumberRow
          label={t`Review rounds`}
          help={t`0 reads each page once. Higher lets the AI check its work again.`}
          value={maxRefinements}
          onChange={onMaxRefinementsChange}
          placeholder="0"
          min={0}
          max={10}
          step={1}
        />
      </SettingsGroup>

      <SettingsGroup title={t`Types the AI can use`}>
        <OpenRow
          label={t`Section types`}
          help={t`What a page can become, and how each kind is laid out.`}
          pill={<StatusPill kind="default">{typeCount(sectionTypeCount)}</StatusPill>}
          tab="section-types"
        />
        <OpenRow
          label={t`Box types`}
          help={t`Groups the AI can wrap text in, like a list or a table.`}
          pill={<StatusPill kind="default">{typeCount(boxTypeCount)}</StatusPill>}
          tab="container-types"
        />
        <OpenRow
          label={t`Text types`}
          help={t`The role of each piece of text. Page numbers and headers are left out.`}
          pill={
            <StatusPill kind="default">
              {textTypesLeftOut > 0 ? t`${textTypesLeftOut} left out` : typeCount(textTypeCount)}
            </StatusPill>
          }
          tab="text-types"
        />
      </SettingsGroup>

      <SettingsGroup title={t`AI instructions`} note={t`What the AI is told at each part`}>
        <OpenRow
          label={t`Page sectioning`}
          help={t`Splits each page into sections and labels each piece of text.`}
          pill={<InstructionPill promptName={mainPrompt.name} enabled={mainPrompt.enabled} task="page_sectioning" bookLabel={bookLabel} model={model} draft={sectioningDraft} />}
          tab="sectioning-prompt"
        />
        <OpenRow
          label={t`Sectioning review`}
          help={t`Checks the sectioning again when review rounds are above 0.`}
          pill={<InstructionPill promptName="page_sectioning_refinement" task="page_sectioning" bookLabel={bookLabel} model={model} draft={refinementDraft} />}
          tab="refinement-prompt"
        />
      </SettingsGroup>
    </SettingsGroups>
  )
}
