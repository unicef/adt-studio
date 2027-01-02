import { OutputReview } from "../../../components/OutputReview"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Loader2, Pencil, Save } from "lucide-react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, apiErrorStatus, type CoreTtsCatalogEntry } from "@/api/client"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useFloatingSave } from "../../../components/floating-save"

const badgeClass =
  "ml-1.5 inline-flex rounded px-1 py-0.5 text-[9px] font-medium ring-1 ring-inset"

const quietBadgeClass =
  "inline-flex items-center rounded-full border bg-transparent px-2 py-0.5 text-[10.5px] font-normal text-muted-foreground"

export function CoreTtsBadges({ entry, quiet = false }: { entry?: CoreTtsCatalogEntry; quiet?: boolean }) {
  const { t } = useLingui()

  if (!entry) return null

  if (quiet) {
    return (
      <>
        {entry.transformations.includes("latex-to-speech") ? <span className={quietBadgeClass}>{t`Math read as words`}</span> : null}
        {entry.transformations.includes("language-normalization") ? <span className={quietBadgeClass}>{t`Adjusted for speech`}</span> : null}
        {entry.status === "failed" ? <span className={cn(quietBadgeClass, "border-destructive/40 text-destructive")}>{t`Couldn't prepare`}</span> : null}
        {entry.generation.mode === "manual" ? <span className={quietBadgeClass}>{t`Edited by you`}</span> : null}
      </>
    )
  }

  return (
    <>
      {entry.transformations.includes("latex-to-speech") ? (
        <span className={cn(badgeClass, "bg-violet-50 text-violet-700 ring-violet-200")}>{t`LaTeX converted`}</span>
      ) : null}
      {entry.transformations.includes("language-normalization") ? (
        <span className={cn(badgeClass, "bg-blue-50 text-blue-700 ring-blue-200")}>{t`Normalized`}</span>
      ) : null}
    </>
  )
}

export function CoreTtsSpeechEditor({
  bookLabel,
  language,
  displayText,
  entry,
  version,
  sourceSignature,
  showSpeechStatus = false,
  dirty = false,
  restoring = false,
  onEditingChange,
  accent,
  editing: controlledEditing,
  onEditingToggle,
  disabled = false,
}: {
  bookLabel: string
  language: string
  displayText: string
  entry?: CoreTtsCatalogEntry
  version: number
  sourceSignature: string
  showSpeechStatus?: boolean
  dirty?: boolean
  restoring?: boolean
  /** Reports, per entry, whether its editor holds an open edit or a save in flight. */
  onEditingChange?: (id: string, language: string, editing: boolean) => void
  /** Accent colour of the new Read aloud screen; switches to its restyled editor. */
  accent?: string
  /** Controlled open/closed state, for a parent that opens the editor from its own button. */
  editing?: boolean
  onEditingToggle?: (editing: boolean) => void
  disabled?: boolean
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const [ownEditing, setOwnEditing] = useState(false)
  const editing = (controlledEditing ?? ownEditing) && !disabled
  const editingRef = useRef(false)
  editingRef.current = editing
  const onEditingToggleRef = useRef(onEditingToggle)
  onEditingToggleRef.current = onEditingToggle
  const setEditing = useCallback((next: boolean) => {
    editingRef.current = next
    setOwnEditing(next)
    onEditingToggleRef.current?.(next)
  }, [])
  const baseline = useRef({ baseVersion: version, sourceSignature, speechText: entry?.speechText })
  const hasPreparedText = !!entry?.speechText && (entry.changed || entry.generation.mode === "manual")
  const initialText = hasPreparedText ? (entry?.speechText ?? displayText) : displayText
  const [value, setValueState] = useState(initialText)
  const valueRef = useRef(initialText)
  const setValue = useCallback((next: string) => {
    valueRef.current = next
    setValueState(next)
  }, [])
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const scope = useMemo(() => ({ bookLabel, language, id: entry?.id }), [bookLabel, language, entry?.id])
  const scopeRef = useRef(scope)
  scopeRef.current = scope

  useEffect(() => {
    setEditing(false)
    savingRef.current = false
    setSaving(false)
  }, [scope, setEditing])

  useEffect(() => {
    if (!entry?.id || !onEditingChange) return
    onEditingChange(entry.id, language, editing || saving)
    return () => onEditingChange(entry.id, language, false)
  }, [entry?.id, language, editing, saving, onEditingChange])

  // Set only by this draft's own rejected Save (409) and cleared by the next
  // explicit Save. Until then a refreshed read may update the source receipt.
  const conflictedRef = useRef(false)

  useEffect(() => {
    if (savingRef.current) return
    if (editingRef.current) {
      // #747: a display translation saved first changes this language's speech
      // source, so the retained draft was refused forever. After its own 409,
      // adopt only the refreshed source receipt. The draft keeps its own base
      // version: the server still merges solely when this entry is unchanged in
      // saved history, so another writer's change to it remains a conflict.
      if (conflictedRef.current) baseline.current = { ...baseline.current, sourceSignature }
      return
    }
    conflictedRef.current = false
    baseline.current = { baseVersion: version, sourceSignature, speechText: entry?.speechText }
    setValue(initialText)
    setError(null)
  }, [entry?.generation.generatedAt, entry?.speechText, initialText, entry?.status, editing, saving, version, sourceSignature, scope, setValue])

  const save = async (forNavigation = false) => {
    if (restoring) throw new Error(t`Please wait for the current operation to finish`)
    if (savingRef.current) {
      if (forNavigation) throw new Error(t`A save is still in progress. Wait for it to finish before leaving.`)
      return
    }
    if (!entry) return
    const submittedText = valueRef.current
    if (!submittedText.trim() || submittedText === baseline.current.speechText) {
      setEditing(false)
      return
    }
    const submittedScope = scope
    const submittedBaseline = baseline.current
    conflictedRef.current = false
    savingRef.current = true
    setSaving(true)
    setError(null)
    try {
      const result = await api.updateCoreTtsEntry(bookLabel, language, entry.id, submittedText, submittedBaseline.baseVersion, submittedBaseline.sourceSignature)
      // Only our own acknowledgment advances the retained draft's guard.
      // Refetches or another entry's response must not certify a successor.
      if (scopeRef.current === submittedScope) {
        baseline.current = { ...submittedBaseline, baseVersion: result.version, speechText: submittedText }
        if (valueRef.current === submittedText) setEditing(false)
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "text-catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "tts"] }),
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "tts-timestamps"] }),
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "step-status"] }),
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] }),
      ])
    } catch (err) {
      if (scopeRef.current === submittedScope) {
        setError(err instanceof Error ? err.message : String(err))
        if (apiErrorStatus(err) === 409) {
          conflictedRef.current = true
          // Refresh the source receipt for the retained draft; editing keeps its text.
          void queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "text-catalog"] })
        }
      }
      throw err
    } finally {
      if (scopeRef.current === submittedScope) {
        savingRef.current = false
        setSaving(false)
      }
    }
    if (forNavigation && scopeRef.current === submittedScope && editingRef.current) {
      const message = t`Newer edits are still unsaved. Save them before leaving.`
      setError(message)
      throw new Error(message)
    }
  }

  useFloatingSave({
    id: `speech-text:${language}:${entry?.id ?? "absent"}`,
    dirty: editing,
    saving,
    stage: "translate",
    label: t`Speech text`,
    onSave: () => save(),
    onSaveStay: () => save(true),
    onDiscard: () => { setValue(initialText); setEditing(false); setError(null) },
    saveDisabledReason: restoring ? t`Please wait for the current operation to finish` : !value.trim() ? t`Enter prepared speech text` : undefined,
  })

  if (!entry) return null

  // A pass-through/fallback entry is not a separately prepared text. Editing
  // display text must not make its old copy suddenly appear as a speech area.
  const showPreparationReview = hasPreparedText || showSpeechStatus ||
    (entry.generation.mode === "generated" && entry.status === "failed")

  if (accent) {
    return (
      <AccentSpeechEditor
        bookLabel={bookLabel}
        language={language}
        entry={entry}
        accent={accent}
        editing={editing}
        hasPreparedText={hasPreparedText}
        showPreparationReview={showPreparationReview}
        dirty={dirty}
        value={value}
        saving={saving}
        error={error}
        disabled={disabled || restoring}
        onChange={(next) => { if (!restoring) setValue(next) }}
        onEdit={() => { if (!restoring) setEditing(true) }}
        onSave={() => { void save().catch(() => {}) }}
        onCancel={() => {
          if (restoring) return
          setValue(initialText)
          setEditing(false)
          setError(null)
        }}
      />
    )
  }

  return (
    <div className={cn("mt-0.5", (hasPreparedText || editing) && "border-l-2 border-violet-200 pl-2")}>
      {editing ? (
        <div className="space-y-1">
          <textarea
            value={value}
            onChange={(event) => { if (!restoring) setValue(event.target.value) }}
            disabled={restoring}
            aria-label={t`Prepared speech text`}
            placeholder={t`Enter prepared speech text`}
            rows={2}
            className="w-full resize-y rounded border border-violet-200 bg-violet-50/30 px-2 py-1 text-xs leading-relaxed focus:border-violet-400 focus:outline-none focus:ring-1 focus:ring-violet-300"
          />
          <div className="flex items-center gap-1.5">
            <Button size="sm" className="h-6 px-2 text-[10px]" disabled={restoring || saving || !value.trim()} onClick={() => { void save().catch(() => {}) }}>
              {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Save className="h-3 w-3" />}
              {t`Save speech text`}
            </Button>
            <Button variant="ghost" size="sm" className="h-6 px-2 text-[10px]" disabled={restoring || saving} onClick={() => { if (restoring) return; setValue(initialText); setEditing(false); setError(null) }}>
              {t`Cancel`}
            </Button>
          </div>
        </div>
      ) : (
        <>
          {hasPreparedText && <p className="px-1 py-0.5 text-xs leading-relaxed text-violet-800">{entry.speechText}</p>}
          <div className="flex items-center justify-end gap-1">
            {showPreparationReview && <OutputReview bookLabel={bookLabel} id={entry.id} kinds={["preparation"]} language={language} dirty={dirty} description={entry.status === "failed" ? entry.failureReason : undefined} compact />}
            <button
              type="button"
              disabled={restoring}
              onClick={() => { if (!restoring) setEditing(true) }}
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-50 hover:bg-muted hover:text-violet-700 hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title={t`Edit speech text`}
              aria-label={t`Edit speech text`}
            >
              <Pencil className="h-3 w-3" />
            </button>
          </div>
        </>
      )}
      {error ? <p className="mt-1 text-[10px] text-red-700">{error}</p> : null}
    </div>
  )
}

function AccentSpeechEditor({
  bookLabel,
  language,
  entry,
  accent,
  editing,
  hasPreparedText,
  showPreparationReview,
  dirty,
  value,
  saving,
  error,
  disabled,
  onChange,
  onEdit,
  onSave,
  onCancel,
}: {
  bookLabel: string
  language: string
  entry: CoreTtsCatalogEntry
  accent: string
  editing: boolean
  hasPreparedText: boolean
  showPreparationReview: boolean
  dirty: boolean
  value: string
  saving: boolean
  error: string | null
  disabled: boolean
  onChange: (value: string) => void
  onEdit: () => void
  onSave: () => void
  onCancel: () => void
}) {
  const { t } = useLingui()
  const failed = entry.status === "failed"
  if (!editing && !hasPreparedText && !failed && !error && !showPreparationReview) return null
  return (
    <div
      className="mt-1 border-l-2 pl-2.5 animate-in fade-in duration-200 motion-reduce:animate-none"
      style={{ borderColor: `color-mix(in srgb, ${accent} 45%, transparent)`, ["--speech-accent" as string]: accent }}
    >
      {failed && entry.failureReason ? <p className="mb-1 text-[12px] leading-snug text-destructive">{entry.failureReason}</p> : null}
      {editing ? (
        <div className="flex flex-col gap-2">
          <textarea
            value={value}
            onChange={(event) => onChange(event.target.value)}
            disabled={disabled}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault()
                onCancel()
              }
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault()
                onSave()
              }
            }}
            autoFocus
            aria-label={t`What is read aloud`}
            placeholder={t`Write the words the voice should say`}
            rows={2}
            className="w-full resize-y rounded-md border bg-background px-2 py-1.5 text-[12.5px] leading-relaxed text-foreground outline-none transition-[border-color,box-shadow] duration-150 focus:border-[color-mix(in_srgb,var(--speech-accent)_55%,transparent)] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--speech-accent)_18%,transparent)]"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={disabled || saving || !value.trim()}
              onClick={onSave}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12px] font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-45"
              style={{ backgroundColor: accent }}
            >
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Save className="size-3.5" />}
              {t`Save what is read`}
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={onCancel}
              className="inline-flex h-8 items-center rounded-lg px-3 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-45"
            >
              {t`Cancel`}
            </button>
          </div>
        </div>
      ) : hasPreparedText ? (
        <button
          type="button"
          onClick={disabled ? undefined : onEdit}
          aria-disabled={disabled || undefined}
          title={t`Edit what is read aloud`}
          className="group/speech flex w-full items-start gap-2 rounded-md px-1 py-0.5 text-left text-[12.5px] leading-relaxed text-muted-foreground transition-colors hover:bg-muted aria-disabled:cursor-default aria-disabled:hover:bg-transparent"
        >
          <span className="sr-only">{t`Read aloud as:`}</span>
          <span className="min-w-0 flex-1">{entry.speechText}</span>
          {!disabled && <Pencil className="mt-1 size-3 shrink-0 opacity-0 transition-opacity group-hover/speech:opacity-100 group-focus-visible/speech:opacity-100" />}
        </button>
      ) : null}
      {!editing && showPreparationReview ? (
        <OutputReview bookLabel={bookLabel} id={entry.id} kinds={["preparation"]} language={language} dirty={dirty} compact />
      ) : null}
      {error ? <p className="mt-1 text-[12px] text-destructive">{error}</p> : null}
    </div>
  )
}
