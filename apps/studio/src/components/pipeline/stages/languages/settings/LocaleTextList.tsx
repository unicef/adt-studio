import { useId, useState, type ReactNode } from "react"
import { useLingui } from "@lingui/react/macro"
import { ChevronRight, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  LevelIntro,
  SD_INPUT,
  SettingsGroup,
  SettingsGroups,
  StatusPill,
} from "@/components/app/screens/pipeline/settings/StepSettingsDialog/SettingsRow"
import { cn } from "@/lib/utils"
import { displayLang } from "../lib/display-lang"
import { SD_TEXTAREA } from "./parts"

/**
 * A text per language, one level down (Speaking style, Text preparation): a "default" text
 * for every language, then one row per language. Each row opens its own editor in place.
 */
export function LocaleTextList({
  intro,
  entries,
  onChange,
  onRemove,
  onAdd,
  defaultLabel,
  defaultHelp,
  listTitle,
  emptyText,
  addPlaceholder,
}: {
  intro: ReactNode
  entries: Record<string, string>
  onChange: (key: string, value: string) => void
  onRemove: (key: string) => void
  /** Adds a language; returns false when the code is empty or already listed. */
  onAdd: (code: string) => boolean
  defaultLabel: string
  defaultHelp: string
  listTitle: string
  emptyText: string
  addPlaceholder: string
}) {
  const { t } = useLingui()
  const [open, setOpen] = useState<Set<string>>(() => new Set())
  const [adding, setAdding] = useState(false)
  const [code, setCode] = useState("")
  const keys = Object.keys(entries)
    .filter((key) => key !== "default")
    .sort()

  const toggle = (key: string) =>
    setOpen((current) => {
      const next = new Set(current)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })

  const add = () => {
    const key = code.trim()
    if (!onAdd(key)) return
    setOpen((current) => new Set(current).add(key.toLowerCase().replaceAll("_", "-")))
    setCode("")
    setAdding(false)
  }

  return (
    <SettingsGroups>
      <LevelIntro
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 rounded-lg text-[13px]"
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden className="size-3.5" />
            {t`Add a language`}
          </Button>
        }
      >
        {intro}
      </LevelIntro>

      {adding && (
        <div className="flex items-center gap-2 rounded-xl border bg-background px-5 py-3">
          <Input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") add()
              if (event.key === "Escape") {
                event.stopPropagation()
                setAdding(false)
                setCode("")
              }
            }}
            placeholder={addPlaceholder}
            aria-label={t`Language code`}
            className={cn(SD_INPUT, "w-48")}
            autoFocus
          />
          <Button type="button" size="sm" className="h-9 rounded-lg" onClick={add}>
            {t`Add`}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-9 rounded-lg"
            onClick={() => {
              setAdding(false)
              setCode("")
            }}
          >
            {t`Cancel`}
          </Button>
        </div>
      )}

      <SettingsGroup title={t`Every language`}>
        <EntryRow
          label={defaultLabel}
          help={defaultHelp}
          value={entries.default ?? ""}
          open={open.has("default")}
          onToggle={() => toggle("default")}
          onChange={(value) => onChange("default", value)}
        />
      </SettingsGroup>

      <SettingsGroup title={listTitle}>
        {keys.length === 0 ? (
          <p className="px-5 py-4 text-[13px] text-muted-foreground">{emptyText}</p>
        ) : (
          keys.map((key) => (
            <EntryRow
              key={key}
              label={displayLang(key)}
              code={key}
              value={entries[key] ?? ""}
              open={open.has(key)}
              onToggle={() => toggle(key)}
              onChange={(value) => onChange(key, value)}
              onRemove={() => onRemove(key)}
            />
          ))
        )}
      </SettingsGroup>
    </SettingsGroups>
  )
}

function EntryRow({
  label,
  code,
  help,
  value,
  open,
  onToggle,
  onChange,
  onRemove,
}: {
  label: string
  code?: string
  help?: string
  value: string
  open: boolean
  onToggle: () => void
  onChange: (value: string) => void
  onRemove?: () => void
}) {
  const { t } = useLingui()
  const panelId = useId()
  const preview = value.trim().split("\n")[0] ?? ""
  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        className="group flex w-full items-center gap-6 px-5 py-3.5 text-left transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-2 focus-visible:ring-(--sd-accent) focus-visible:ring-inset"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-[14px] font-medium text-foreground">
            {label}
            {code && code !== label && <span className="ml-2 text-[13px] font-normal text-muted-foreground">{code}</span>}
          </span>
          <span className="truncate text-[13px] text-muted-foreground">
            {help ?? (preview || t`Empty`)}
          </span>
        </span>
        {!value.trim() && <StatusPill kind="off">{t`Empty`}</StatusPill>}
        <ChevronRight
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
            open && "rotate-90",
          )}
        />
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-2 px-5 pb-4">
          <textarea
            value={value}
            onChange={(event) => onChange(event.target.value)}
            aria-label={label}
            rows={5}
            className={cn(SD_TEXTAREA, "min-h-28")}
          />
          {onRemove && (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 rounded-lg text-[13px] text-muted-foreground hover:text-destructive"
                onClick={onRemove}
              >
                <Trash2 aria-hidden className="size-3.5" />
                {t`Remove ${label}`}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
