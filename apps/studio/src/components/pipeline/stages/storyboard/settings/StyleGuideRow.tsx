import { useState, type ReactNode } from "react"
import { Eye, Wand2 } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { usePages } from "@/hooks/use-pages"
import { useStyleguides } from "@/hooks/use-presets"
import { STEP_SETTINGS_ANCHORS } from "@/components/app/screens/pipeline/settings/searchIndex"
import { SD_INPUT, SettingsRow } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { cn } from "@/lib/utils"
import { titleCase } from "./labels"
import { GenerateStyleguideDialog, StyleguidePreviewDialog } from "./StyleguideDialogs"

const noStyleguideId = "__none__"

/** The book's style guide: pick one, look at it, or make one from pages. */
export function StyleGuideRow({ bookLabel, value, onChange, mark }: { bookLabel: string; value: string; onChange: (name: string) => void; /** After the name: what an unsaved change replaces. */ mark?: ReactNode }) {
  const { t } = useLingui()
  const { data: pages } = usePages(bookLabel)
  const { data } = useStyleguides(bookLabel)
  const [generateOpen, setGenerateOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewName, setPreviewName] = useState<string | null>(null)
  const hasPages = (pages?.length ?? 0) > 0

  return (
    <>
      <SettingsRow
        id={STEP_SETTINGS_ANCHORS.storyboardStyleguide}
        label={
          <>
            {t`Style guide`}
            {mark}
          </>
        }
        help={t`Keeps colours and patterns the same across pages.`}
        control={(ids) => (
          <>
            {value && (
              <Button
                type="button"
                variant="outline"
                className="size-9 rounded-lg p-0"
                onClick={() => {
                  setPreviewName(value)
                  setPreviewOpen(true)
                }}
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
                onClick={() => setGenerateOpen(true)}
                aria-label={t`Make a style guide from pages`}
                title={t`Make a style guide from pages`}
              >
                <Wand2 aria-hidden />
              </Button>
            )}
            <Select value={value || noStyleguideId} onValueChange={(next) => onChange(next === noStyleguideId ? "" : next)}>
              <SelectTrigger id={ids.controlId} aria-describedby={ids.helpId} className={cn(SD_INPUT, "w-60 text-left")}>
                <SelectValue>{value ? titleCase(value) : t`None`}</SelectValue>
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value={noStyleguideId}>
                  <span className="text-muted-foreground">{t`None`}</span>
                </SelectItem>
                {(data?.styleguides ?? []).map((name) => (
                  <SelectItem key={name} value={name}>
                    {titleCase(name)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        )}
      />
      <StyleguidePreviewDialog bookLabel={bookLabel} name={previewName} open={previewOpen} onOpenChange={setPreviewOpen} />
      <GenerateStyleguideDialog bookLabel={bookLabel} open={generateOpen} onOpenChange={setGenerateOpen} onGenerated={onChange} />
    </>
  )
}
