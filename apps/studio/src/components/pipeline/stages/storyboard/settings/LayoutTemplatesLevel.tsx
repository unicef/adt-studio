import { useEffect, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { ChevronLeft } from "lucide-react"
import { plural } from "@lingui/core/macro"
import { Trans, useLingui } from "@lingui/react/macro"
import { api } from "@/api/client"
import { Button } from "@/components/ui/button"
import { TemplateViewer } from "@/components/pipeline/components/TemplateViewer"
import { LevelIntro, OpenRow, StatusPill } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { useLevelHeading, useSettingsDialog } from "@/components/app/screens/pipeline/settings/StepSettingsDialog/dialogContext"
import { cn } from "@/lib/utils"
import { strategyDisplayName, titleCase } from "./labels"

export interface LayoutTemplatesLevelProps {
  bookLabel: string
  /** True while this level is on screen. Off screen it keeps an edited template mounted. */
  active: boolean
  templates: string[]
  /** Template name → the layouts that fill it in. */
  usedBy: Record<string, string[]>
  /** The template the default layout fills in, if it is a template layout. */
  inUse: string
  /** The template open in the editor. */
  open: string
  onOpen: (name: string) => void
  /** The unsaved text of the open template. */
  draft: string | null
  onDraftChange: (content: string | null) => void
}

/**
 * Layout templates, one level down: the list of page templates, each opening its
 * Liquid/HTML editor in place. An edited template stays mounted when the user moves to
 * another level so the edit is kept until Save or Cancel.
 */
export function LayoutTemplatesLevel(props: LayoutTemplatesLevelProps) {
  const { active, open, draft } = props
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!active) setEditing(false)
  }, [active])

  const showEditor = active && editing && Boolean(open)
  const keepEditor = Boolean(open) && (showEditor || draft != null)
  if (!active && !keepEditor) return null

  return (
    <div className={active ? "flex h-full min-h-0 flex-col gap-4" : "hidden"}>
      {active && !showEditor && (
        <TemplateList
          {...props}
          onOpen={(name) => {
            props.onOpen(name)
            setEditing(true)
          }}
        />
      )}
      {showEditor && <EditorBar name={open} onBack={() => setEditing(false)} />}
      {keepEditor && (
        <div
          className={cn(
            "min-h-0 flex-1",
            // TemplateViewer's own title and padding: the dialog header names the template.
            "[&>div]:p-0 [&>div>div:first-child]:hidden",
            !showEditor && "hidden",
          )}
        >
          <TemplateViewer
            templateName={open}
            bookLabel={props.bookLabel}
            title={titleCase(open)}
            description=""
            contentDraft={draft}
            onContentChange={props.onDraftChange}
          />
        </div>
      )}
    </div>
  )
}

function TemplateList({ bookLabel, templates, usedBy, inUse, open, draft, onOpen }: LayoutTemplatesLevelProps) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  const count = t`${plural(templates.length, { one: "# template", other: "# templates" })}`
  useLevelHeading(t`Layout templates`, t`${dialog?.stepName ?? ""} · ${count}`)

  return (
    <div className="flex shrink-0 flex-col gap-6">
      <LevelIntro>
        <Trans>Template layouts fill these pages with the section's text and pictures. The AI is not used.</Trans>
      </LevelIntro>
      {templates.length === 0 ? (
        <p className="rounded-xl border px-5 py-6 text-center text-[13px] text-muted-foreground">
          <Trans>No templates found.</Trans>
        </p>
      ) : (
        <div role="list" aria-label={t`Layout templates`} className="flex flex-col divide-y overflow-hidden rounded-xl border bg-background">
          {templates.map((name) => {
            const layouts = usedBy[name] ?? []
            return (
              <div role="listitem" key={name}>
                <OpenRow
                  label={titleCase(name)}
                  help={
                    layouts.length > 0
                      ? t`Used by the ${layouts.map(strategyDisplayName).join(", ")} layout.`
                      : t`Not used by any layout.`
                  }
                  onOpen={() => onOpen(name)}
                  pill={
                    <span className="flex items-center gap-1.5">
                      {name === inUse && <StatusPill kind="default">{t`Default layout`}</StatusPill>}
                      <TemplatePill bookLabel={bookLabel} name={name} unsaved={draft != null && name === open} />
                    </span>
                  }
                />
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** Default / Edited for a template. Shares TemplateViewer's query. */
function TemplatePill({ bookLabel, name, unsaved }: { bookLabel: string; name: string; unsaved: boolean }) {
  const { data } = useQuery({
    queryKey: ["templates", name, bookLabel],
    queryFn: () => api.getTemplate(name, bookLabel),
    staleTime: 30_000,
  })
  return <StatusPill kind={unsaved || data?.source === "book" ? "edited" : "default"} />
}

function EditorBar({ name, onBack }: { name: string; onBack: () => void }) {
  const { t } = useLingui()
  const dialog = useSettingsDialog()
  useLevelHeading(titleCase(name), t`${dialog?.stepName ?? ""} · Layout template`)
  return (
    <div className="flex shrink-0 items-center">
      <Button type="button" variant="ghost" size="compact" className="-ml-2 text-[13px]" onClick={onBack}>
        <ChevronLeft aria-hidden />
        <Trans>All layout templates</Trans>
      </Button>
    </div>
  )
}
