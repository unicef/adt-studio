import { Eye, Wand2 } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useBookFonts } from "@/hooks/use-book-fonts"
import { usePages } from "@/hooks/use-pages"
import { useTypography } from "@/hooks/use-typography"
import { STEP_SETTINGS_ANCHORS } from "@/components/app/screens/pipeline/settings/searchIndex"
import {
  NumberRow,
  OpenRow,
  SD_INPUT,
  SelectRow,
  SettingsGroup,
  SettingsGroups,
  SettingsRow,
  StatusPill,
  SwitchRow,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { InstructionPill } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/InstructionView"
import { cn } from "@/lib/utils"
import { SegmentedControl } from "@/components/ui/segmented-control"
import { useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { titleCase } from "./labels"
import { EditedAnyPill } from "./EditedAnyPill"

export type VisualReviewPrompt = "visual_review" | "visual_review_flexible"

export interface StoryboardOptionsProps {
  bookLabel: string
  defaultLayout: string
  layouts: { id: string; name: string }[]
  onDefaultLayoutChange: (value: string) => void
  templateCount: number
  styleguide: string
  styleguides: string[]
  onStyleguideChange: (value: string) => void
  onPreviewStyleguide: () => void
  onGenerateStyleguide: () => void
  temperature: string
  onTemperatureChange: (value: string) => void
  applyBodyBackground: boolean
  onApplyBodyBackgroundChange: (value: boolean) => void
  visualReviewPrompt: VisualReviewPrompt
  onVisualReviewPromptChange: (value: VisualReviewPrompt) => void
  maxIterations: string
  onMaxIterationsChange: (value: string) => void
  rendering: { promptName: string; model: string; draft: unknown }
  activityCount: number
  activityDrafts: unknown[]
  imageDrafts: unknown[]
}

const noStyleguideId = "__none__"

/** Storyboard's options level (Figma "Storyboard options"). */
export function StoryboardOptions(props: StoryboardOptionsProps) {
  const { t } = useLingui()
  const { bookLabel } = props
  const dialog = useSettingsDialog()
  const { data: fonts } = useBookFonts(bookLabel)
  const { data: typography } = useTypography(bookLabel)
  const { data: pages } = usePages(bookLabel)
  const fontCount = fonts?.fonts.length ?? 0
  const hasPages = (pages?.length ?? 0) > 0

  return (
    <SettingsGroups>
      <SettingsGroup title={t`Layout`}>
        <SelectRow
          label={t`Default layout`}
          help={t`Used for sections that have no layout of their own.`}
          value={props.defaultLayout}
          options={props.layouts.map((layout) => ({ value: layout.id, label: layout.name }))}
          onValueChange={props.onDefaultLayoutChange}
          placeholder={t`Pick a layout`}
        />
        <OpenRow
          label={t`Layout templates`}
          help={t`The page templates Storyboard fills in.`}
          tab="layout-templates"
          pill={<StatusPill kind="default">{t`${plural(props.templateCount, { one: "# template", other: "# templates" })}`}</StatusPill>}
        />
      </SettingsGroup>

      <SettingsGroup title={t`Fonts and text`}>
        <OpenRow
          label={t`Fonts`}
          help={t`Fonts attached to this book and what each is used for.`}
          tab="fonts"
          pill={<StatusPill kind="default">{t`${plural(fontCount, { one: "# font", other: "# fonts" })}`}</StatusPill>}
        />
        <OpenRow
          label={t`Text sizes`}
          help={t`Sizes for titles, body text and captions on phone and desktop.`}
          tab="text-sizes"
          pill={
            typography ? (
              typography.isDefault ? (
                <StatusPill kind="default">{t`Detected`}</StatusPill>
              ) : (
                <StatusPill kind="edited" />
              )
            ) : undefined
          }
        />
      </SettingsGroup>

      <SettingsGroup title={t`AI page design`}>
        <SettingsRow
          id={STEP_SETTINGS_ANCHORS.storyboardStyleguide}
          label={t`Style guide`}
          help={t`Keeps colours and patterns the same across pages.`}
          control={(ids) => (
            <>
              {props.styleguide && (
                <Button
                  type="button"
                  variant="outline"
                  className="size-9 rounded-lg p-0"
                  onClick={props.onPreviewStyleguide}
                  aria-label={t`Preview the style guide`}
                  title={t`Preview the style guide`}
                >
                  <Eye aria-hidden />
                </Button>
              )}
              {hasPages && (
                <Button
                  type="button"
                  variant="outline"
                  className="size-9 rounded-lg p-0"
                  onClick={props.onGenerateStyleguide}
                  aria-label={t`Make a style guide from pages`}
                  title={t`Make a style guide from pages`}
                >
                  <Wand2 aria-hidden />
                </Button>
              )}
              <Select
                value={props.styleguide || noStyleguideId}
                onValueChange={(value) => props.onStyleguideChange(value === noStyleguideId ? "" : value)}
              >
                <SelectTrigger
                  id={ids.controlId}
                  aria-describedby={ids.helpId}
                  className={cn(SD_INPUT, "w-60 text-left")}
                >
                  <SelectValue>{props.styleguide ? titleCase(props.styleguide) : t`None`}</SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectItem value={noStyleguideId}>
                    <span className="text-muted-foreground">{t`None`}</span>
                  </SelectItem>
                  {props.styleguides.map((name) => (
                    <SelectItem key={name} value={name}>
                      {titleCase(name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
        />
        <NumberRow
          id={STEP_SETTINGS_ANCHORS.storyboardTemperature}
          label={t`Creativity`}
          help={t`0 gives the same result every time. 2 is the most varied.`}
          value={props.temperature}
          onChange={props.onTemperatureChange}
          min={0}
          max={2}
          step={0.1}
          placeholder="0.3"
        />
        <SwitchRow
          id={STEP_SETTINGS_ANCHORS.storyboardDisplay}
          label={t`Use page background colours`}
          help={t`Pages keep the background colour of the original.`}
          checked={props.applyBodyBackground}
          onCheckedChange={props.onApplyBodyBackgroundChange}
        />
      </SettingsGroup>

      <SettingsGroup title={t`Page check`}>
        <SettingsRow
          id={STEP_SETTINGS_ANCHORS.storyboardMatchDesign}
          label={t`Match the original`}
          help={t`Strict sends back more pages so they look closer to the PDF.`}
          control={(ids) => (
            // The kit's SegmentedRow gives the control no width, so its options touch.
            <SegmentedControl<VisualReviewPrompt>
              className="w-[184px]"
              value={props.visualReviewPrompt}
              options={[
                { value: "visual_review_flexible", label: t`Flexible` },
                { value: "visual_review", label: t`Strict` },
              ]}
              onValueChange={props.onVisualReviewPromptChange}
              color={dialog?.hex}
              ariaLabelledBy={ids.labelId}
            />
          )}
        />
        <NumberRow
          id={STEP_SETTINGS_ANCHORS.storyboardMaxIterations}
          label={t`Check rounds`}
          help={t`How many times the AI can fix a page before it stops.`}
          value={props.maxIterations}
          onChange={props.onMaxIterationsChange}
          min={1}
          max={50}
          step={1}
          placeholder="3"
        />
      </SettingsGroup>

      <SettingsGroup title={t`AI instructions`} note={t`What the AI is told at each part`}>
        <OpenRow
          label={t`Page design`}
          help={
            props.rendering.promptName
              ? t`Builds each section's page from its content.`
              : t`No layout in this book uses the AI to design pages.`
          }
          tab="rendering-prompt"
          disabled={!props.rendering.promptName}
          pill={
            props.rendering.promptName ? (
              <InstructionPill
                promptName={props.rendering.promptName}
                bookLabel={bookLabel}
                model={props.rendering.model}
                draft={props.rendering.draft ?? undefined}
              />
            ) : undefined
          }
        />
        <OpenRow
          label={t`Activities`}
          help={t`One instruction per activity type, plus its answers.`}
          tab="activity-prompts"
          pill={
            props.activityDrafts.some((draft) => draft != null) ? (
              <StatusPill kind="edited" />
            ) : (
              <StatusPill kind="default">{t`${plural(props.activityCount, { one: "# type", other: "# types" })}`}</StatusPill>
            )
          }
        />
        <OpenRow
          label={t`Picture generation`}
          help={t`Makes new pictures or edits existing ones.`}
          tab="image-generation"
          pill={
            <EditedAnyPill
              bookLabel={bookLabel}
              promptNames={PICTURE_PROMPTS}
              drafts={props.imageDrafts}
            />
          }
        />
        <OpenRow
          label={t`Page check`}
          help={t`Compares each page with the original. Read only.`}
          tab="visual-review-prompt"
          pill={<StatusPill kind="read-only" />}
        />
      </SettingsGroup>
    </SettingsGroups>
  )
}

export const PICTURE_PROMPTS = ["ai_image_generation", "ai_image_edit"] as const
