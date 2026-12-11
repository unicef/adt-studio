import { useEffect, useMemo, useState } from "react"
import { Loader2, RotateCcw } from "lucide-react"
import { Trans, useLingui } from "@lingui/react/macro"
import { DEFAULT_TYPOGRAPHY, type TypographyStyle } from "@adt/types"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/sonner"
import { useTypography, useUpdateTypography } from "@/hooks/use-typography"
import { useRegisterDirtyTabs } from "@/hooks/use-settings-dirty-tabs"
import { useFloatingSave } from "@/components/pipeline/components/floating-save"
import { LevelIntro } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { cn } from "@/lib/utils"
import { TokenInput } from "./components/style-editor/controls/TokenInput"
import { FONT_SIZE_TOKEN_LIST } from "./components/style-editor/class-maps"

const MIN_PX = 8
const MAX_PX = 200
// Keep the preview legible without letting a large value blow out the row.
const PREVIEW_MAX_PX = 44

const clampPx = (v: number) => Math.max(MIN_PX, Math.min(MAX_PX, Math.round(v)))

/** Localized labels for the known style keys (falls back to the stored label). */
function useStyleLabel() {
  const { t } = useLingui()
  return (s: TypographyStyle): string => {
    switch (s.key) {
      case "chapter_title":
        return t`Chapter title`
      case "section_heading":
        return t`Section heading`
      case "subheading":
        return t`Subheading`
      case "heading_level_4":
        return t`Heading level 4`
      case "heading_level_5":
        return t`Heading level 5`
      case "heading_level_6":
        return t`Heading level 6`
      case "body":
        return t`Body`
      case "caption":
        return t({ message: "Caption", context: "typography role" })
      default:
        return s.label
    }
  }
}

const GRID = "grid grid-cols-[minmax(5.5rem,1fr)_8.5rem_8.5rem_minmax(0,1.1fr)] items-center gap-x-3"

/**
 * Text sizes, one level down in Storyboard settings. In the settings dialog the sizes
 * save with the dialog's Save (and count as unsaved changes); elsewhere with their own button.
 * `active` is false while another level is on screen: the editor stays mounted (hidden)
 * so its edits survive moving between levels.
 */
export function TypographySettings({ bookLabel, active = true }: { bookLabel: string; active?: boolean }) {
  const { t } = useLingui()
  const styleLabel = useStyleLabel()
  const dialog = useSettingsDialog()
  const inDialog = dialog != null
  const { data, isLoading } = useTypography(bookLabel)
  const update = useUpdateTypography(bookLabel)

  const [styles, setStyles] = useState<TypographyStyle[]>([])

  // Load the server value once; don't clobber in-progress edits on refetch.
  useEffect(() => {
    if (data?.data.styles && styles.length === 0) setStyles(data.data.styles)
  }, [data, styles.length])

  const dirty = useMemo(
    () => data != null && styles.length > 0 && JSON.stringify(styles) !== JSON.stringify(data.data.styles),
    [styles, data],
  )

  const setMobile = (key: string, value: number) => {
    setStyles((prev) => prev.map((s) => (s.key === key ? { ...s, mobilePx: clampPx(value) } : s)))
  }
  const setDesktop = (key: string, value: number) => {
    setStyles((prev) => prev.map((s) => (s.key === key ? { ...s, desktopPx: clampPx(value) } : s)))
  }

  const save = async () => {
    // Clamp floor can't exceed the ceiling.
    const fixed = styles.map((s) => ({ ...s, mobilePx: Math.min(s.mobilePx, s.desktopPx) }))
    try {
      await update.mutateAsync({ styles: fixed })
      setStyles(fixed)
      toast.success(t`Text sizes saved.`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err))
      throw err
    }
  }

  // In the dialog, the footer's Save, Cancel and the unsaved-changes guard cover text sizes too.
  useFloatingSave({
    id: "settings:storyboard:text-sizes",
    dirty: inDialog && dirty,
    saving: update.isPending,
    onSave: save,
    onSaveStay: save,
    onDiscard: () => {
      if (data?.data.styles) setStyles(data.data.styles)
    },
    bar: false,
  })
  useRegisterDirtyTabs("settings:storyboard:text-sizes", "storyboard", inDialog && dirty ? ["text-sizes"] : [])

  if (!active) return null

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
        {inDialog && <TextSizesHeading isDefault={false} />}
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
        <Trans>Loading text sizes…</Trans>
      </div>
    )
  }

  const colHead = "text-[13px] font-medium text-muted-foreground"

  return (
    <div className="flex flex-col gap-6">
      {inDialog && <TextSizesHeading isDefault={(data?.isDefault ?? false) && !dirty} />}
      <LevelIntro
        action={
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="ghost"
              size="compact"
              className="text-[13px]"
              onClick={() => {
                if (data?.detected.styles) setStyles(data.detected.styles)
              }}
            >
              <RotateCcw aria-hidden="true" />
              {t`Reset to detected`}
            </Button>
            <Button
              variant="outline"
              size="compact"
              className="text-[13px]"
              onClick={() => setStyles(DEFAULT_TYPOGRAPHY.styles)}
            >
              {t`Accessible sizes`}
            </Button>
          </div>
        }
      >
        <Trans>
          One text scale for the whole book. It starts from the book's own detected sizes (never
          below 16px), so pages stay close to the original. Use “Accessible sizes” to scale the
          book up, or set each role yourself — pick a Tailwind token or type an exact px. These
          override any size the AI picks, so text stays consistent across every page.
        </Trans>
      </LevelIntro>

      <div role="table" aria-label={t`Text sizes`} className="flex flex-col divide-y rounded-xl border bg-background">
        <div role="row" className={cn(GRID, "px-5 py-2.5")}>
          <div role="columnheader" className={colHead}>
            <Trans>Style</Trans>
          </div>
          <div role="columnheader" className={colHead}>
            <Trans>Mobile</Trans>
          </div>
          <div role="columnheader" className={colHead}>
            <Trans>Desktop</Trans>
          </div>
          <div role="columnheader" className={colHead}>
            <Trans>Preview</Trans>
          </div>
        </div>

        {styles.map((s) => {
          const label = styleLabel(s)
          return (
            <div role="row" key={s.key} className={cn(GRID, "px-5 py-2.5")}>
              <div role="rowheader" className="text-[14px] font-medium">
                {label}
              </div>
              <div role="cell">
                <div role="group" aria-label={t`${label} mobile size`}>
                  <TokenInput
                    value={s.mobilePx}
                    onChange={(v) => setMobile(s.key, v)}
                    tokens={FONT_SIZE_TOKEN_LIST}
                    suffix="px"
                    renderPreview={(tok) => (
                      <span style={{ fontSize: Math.min(tok.value, 22) }}>{t`Aa`}</span>
                    )}
                  />
                </div>
              </div>
              <div role="cell">
                <div role="group" aria-label={t`${label} desktop size`}>
                  <TokenInput
                    value={s.desktopPx}
                    onChange={(v) => setDesktop(s.key, v)}
                    tokens={FONT_SIZE_TOKEN_LIST}
                    suffix="px"
                    renderPreview={(tok) => (
                      <span style={{ fontSize: Math.min(tok.value, 22) }}>{t`Aa`}</span>
                    )}
                  />
                </div>
              </div>
              <div role="cell" className="overflow-hidden">
                <span
                  className="block truncate leading-tight"
                  style={{ fontSize: `${Math.min(s.desktopPx, PREVIEW_MAX_PX)}px` }}
                >
                  {label}
                </span>
              </div>
            </div>
          )
        })}
      </div>

      {!inDialog && (
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => void save().catch(() => {})} disabled={!dirty || update.isPending}>
            {update.isPending ? (
              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : null}
            {t`Save text sizes`}
          </Button>
        </div>
      )}

      <p className="px-1 text-[13px] text-muted-foreground">
        <Trans>Text sizes apply immediately here — re-export to include them in a downloaded book.</Trans>
      </p>
    </div>
  )
}

function TextSizesHeading({ isDefault }: { isDefault: boolean }) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  useLevelHeading(t`Text sizes`, isDefault ? t`${dialog?.stepName ?? ""} · Detected` : t`${dialog?.stepName ?? ""} · Edited`)
  return null
}
