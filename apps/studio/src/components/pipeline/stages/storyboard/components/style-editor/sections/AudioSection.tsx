import { useEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Loader2, TriangleAlert, Volume2 } from "lucide-react"
import { useLingui } from "@lingui/react/macro"
import { api, apiErrorCode } from "@/api/client"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { VersionPicker } from "@/components/pipeline/components/VersionPicker"
import { useElementContext } from "../element-context"

interface AudioSectionProps {
  dataId: string
  /** Page whose storyboard selection owns this inspector. */
  pageId: string
}

/**
 * Authored per-element spoken script (SPEC-0014). Saves immediately - it is
 * not part of the storyboard's floating-save draft. The artifact is keyed by
 * the page that authored each script, so an image moved to another page still
 * resolves its entry through `sourcePageId`.
 */
export function AudioSection({ dataId, pageId }: AudioSectionProps) {
  const { t } = useLingui()
  const { bookLabel } = useElementContext()
  const queryClient = useQueryClient()
  const queryKey = useMemo(
    () => ["books", bookLabel, "element-audio", pageId] as const,
    [bookLabel, pageId],
  )
  const query = useQuery({
    queryKey,
    queryFn: () => api.getElementAudio(bookLabel!, pageId),
    enabled: !!bookLabel,
    // The view also carries the Speech Preparation status, which changes when
    // a pipeline run finishes. Refetching is safe under an open draft: the
    // draft keeps the versions map it started from (see versionsRef below).
    staleTime: 30_000,
  })

  const entry = query.data?.entries.find((candidate) => candidate.nodeId === dataId)
  const sourcePageId = entry?.sourcePageId ?? pageId
  const version = query.data?.versions[sourcePageId]
  const savedText = entry?.text ?? ""

  // Surface a failed Speech Preparation: failed entries are omitted from the
  // ready set, so without this badge the authored script would silently produce
  // no audio. The element-audio view carries it, so no catalog read is needed.
  const preparationFailure = entry?.preparationFailure
    ? (entry.preparationFailure.reason ?? true)
    : undefined

  const [value, setValue] = useState(savedText)
  const [baseline, setBaseline] = useState(savedText)
  const [saving, setSaving] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Only an element-audio conflict (moved or duplicated row) makes the
  // person reload and lose the draft. A busy pipeline also answers 409, but
  // Save can be pressed again; see routes/element-audio.ts for the two codes.
  const [conflict, setConflict] = useState(false)
  const [saved, setSaved] = useState(false)
  const draftRef = useRef({ dataId, dirty: false, versions: query.data?.versions ?? {} })
  const valueRef = useRef(value)
  valueRef.current = value
  const baselineRef = useRef(baseline)
  baselineRef.current = baseline
  // Unsaved drafts survive switching to another element in the same panel.
  const draftsRef = useRef(
    new Map<string, { value: string; baseline: string; versions: Record<string, number> }>(),
  )
  // The versions map the draft is based on. A background refetch must not
  // advance it under an unsaved draft, or the save would silently overwrite
  // another writer's change instead of letting the server return 409.
  const versionsRef = useRef(query.data?.versions ?? {})
  const latestVersionsRef = useRef(query.data?.versions ?? {})
  latestVersionsRef.current = query.data?.versions ?? {}
  useEffect(() => {
    if (draftRef.current.dirty) return
    versionsRef.current = latestVersionsRef.current
  }, [dataId, query.data?.versions])

  useEffect(() => {
    // Adopt the stored script when the selection changes or while the author
    // has no unsaved draft. A refetch must never overwrite typing. `saved` is
    // deliberately left to the save/discard handlers: this effect also runs
    // for the save's own cache update.
    const previous = draftRef.current
    if (previous.dataId !== dataId) {
      if (previous.dirty) {
        draftsRef.current.set(previous.dataId, {
          value: valueRef.current,
          baseline: baselineRef.current,
          versions: previous.versions,
        })
      }
      const stored = draftsRef.current.get(dataId)
      if (stored) {
        draftRef.current = {
          dataId,
          dirty: stored.value !== stored.baseline,
          versions: stored.versions,
        }
        versionsRef.current = stored.versions
        setValue(stored.value)
        setBaseline(stored.baseline)
        setSaved(false)
        setError(null)
        return
      }
      versionsRef.current = latestVersionsRef.current
      setSaved(false)
    } else if (previous.dirty) {
      return
    }
    draftRef.current = { dataId, dirty: false, versions: latestVersionsRef.current }
    setValue(savedText)
    setBaseline(savedText)
    setError(null)
  }, [dataId, savedText])

  const dirty = value !== baseline

  const updateValue = (next: string) => {
    const wasDirty = draftRef.current.dirty
    draftRef.current = {
      dataId,
      dirty: next !== baseline,
      // Snapshot the base map when the draft starts, not when it is stored on
      // a selection change: a background refetch must not re-base an open draft.
      versions: wasDirty ? draftRef.current.versions : { ...versionsRef.current },
    }
    setValue(next)
    setSaved(false)
    setError(null)
    setConflict(false)
  }

  const discard = () => {
    // Reset to the latest saved script, not the draft's starting baseline: a
    // background refetch may have advanced both the text and the row version.
    draftRef.current = { dataId, dirty: false, versions: latestVersionsRef.current }
    draftsRef.current.delete(dataId)
    versionsRef.current = latestVersionsRef.current
    setValue(savedText)
    setBaseline(savedText)
    setSaved(false)
    setError(null)
    setConflict(false)
  }

  const save = async () => {
    if (!bookLabel || saving || restoring || !dirty) return
    setSaving(true)
    setError(null)
    setConflict(false)
    setSaved(false)
    try {
      const view = await api.updateElementAudio(bookLabel, pageId, {
        versions: versionsRef.current,
        entries: [{ nodeId: dataId, text: value, sourcePageId }],
      })
      queryClient.setQueryData(queryKey, view)
      versionsRef.current = view.versions
      draftsRef.current.delete(dataId)
      draftRef.current = { dataId, dirty: false, versions: view.versions }
      setBaseline(value)
      setSaved(true)
      // Fire and forget: the refetches can queue behind slow API reads, and
      // the save has already succeeded, so they must not hold the editor locked.
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "text-catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] }),
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "pages"] }),
        queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "step-status"] }),
      ]).catch(() => {})
    } catch (err) {
      // A busy pipeline also answers 409, but retrying the same save is safe
      // and keeps the draft. Only a moved or duplicated row needs a reload.
      const code = apiErrorCode(err)
      setError(code === "element-audio-conflict" ? t`Audio changed since it was loaded. Loading it again replaces what you typed.` : err instanceof Error ? err.message : String(err))
      setConflict(code === "element-audio-conflict" || code === "element-audio-duplicate")
    } finally {
      setSaving(false)
    }
  }

  const reload = async () => {
    const result = await query.refetch()
    const fresh = result.data
    if (!fresh) return
    const freshText = fresh.entries.find((candidate) => candidate.nodeId === dataId)?.text ?? ""
    versionsRef.current = fresh.versions
    latestVersionsRef.current = fresh.versions
    draftRef.current = { dataId, dirty: false, versions: fresh.versions }
    draftsRef.current.delete(dataId)
    setValue(freshText)
    setBaseline(freshText)
    setSaved(false)
    setError(null)
    setConflict(false)
  }

  if (!bookLabel) return null

  return (
    <section className="my-3 flex flex-col gap-2 rounded-xl border p-3">
      <div className="flex items-center gap-2">
        <Volume2 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <h3 className="min-w-0 flex-1 text-[12.5px] font-semibold text-foreground">{t`Audio on this image`}</h3>
        <VersionPicker
          step="element-audio"
          itemId={sourcePageId}
          currentVersion={version ?? null}
          saving={saving}
          dirty={dirty}
          bookLabel={bookLabel}
          renderSaveBar={false}
          onSave={save}
          onSaveStay={save}
          onDiscard={discard}
          onRestoringChange={setRestoring}
          onRestored={() => {
            draftRef.current = { dataId, dirty: false, versions: versionsRef.current }
            void queryClient.invalidateQueries({ queryKey })
            void queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "text-catalog"] })
            void queryClient.invalidateQueries({ queryKey: ["books", bookLabel, "outputs"] })
          }}
        />
      </div>
      <p className="text-[12px] leading-snug text-muted-foreground">{t`What readers hear when they tap it. Leave it empty for no audio.`}</p>

      {query.isError ? (
        <div className="flex items-center justify-between gap-2">
          <p role="alert" className="text-[12px] leading-snug text-destructive">{t`Couldn't load the element audio.`}</p>
          <Button variant="quiet" size="compact" onClick={() => void query.refetch()}>
            {t`Retry`}
          </Button>
        </div>
      ) : query.isLoading ? (
        <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          {t`Loading...`}
        </div>
      ) : (
        <>
          <Textarea
            value={value}
            onChange={(event) => updateValue(event.target.value)}
            disabled={saving || restoring}
            aria-label={t`Element audio script`}
            placeholder={t`Type what the reader should hear`}
            rows={2}
            className="min-h-0 bg-card text-[12.5px]"
          />
          {preparationFailure ? (
            <p title={typeof preparationFailure === "string" ? preparationFailure : undefined} className="flex items-center gap-1.5 text-[12px] text-destructive">
              <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
              {t`Preparation failed`}
            </p>
          ) : null}
          {(dirty || saving) && !conflict ? (
            <div className="flex items-center gap-1.5">
              <Button size="compact" className="bg-foreground text-background hover:bg-foreground/90" disabled={saving || restoring} onClick={() => void save()}>
                {saving && <Loader2 className="animate-spin motion-reduce:animate-none" />}
                {saving ? t`Saving...` : t`Save`}
              </Button>
              {!saving && (
                <Button variant="ghost" size="compact" onClick={discard} disabled={restoring}>
                  {t`Discard`}
                </Button>
              )}
            </div>
          ) : saved ? (
            <p role="status" className="text-[12px] font-medium text-emerald-700 dark:text-emerald-400">{t`Saved`}</p>
          ) : null}
        </>
      )}
      {error ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-[12px] leading-snug text-destructive">
            {error}
          </p>
          {conflict ? (
            <Button variant="quiet" size="compact" onClick={() => void reload()}>
              {t`Load again`}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
