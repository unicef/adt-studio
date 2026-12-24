import { useCallback, useMemo } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useLingui } from "@lingui/react/macro"
import { api, type TocEntry, type TocGenerationOutput } from "@/api/client"
import { rebaseTocDraft } from "@/lib/rebase-toc-draft"
import { useDocumentEdits } from "../shared/useDocumentEdits"
import { clampLevel, entryKey, getEntries, sameEntry, setEntries } from "./tocRows"

/** After a save, edits still waiting are made against the version it wrote. */
const acknowledgeVersion = <G extends { baseVersion: number }>(guard: G, result: { version: number }): G => ({ ...guard, baseVersion: result.version })

export function useTocEdits(label: string, doc: TocGenerationOutput | null | undefined, locked: boolean, accent?: string) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  // Edit guard: the table of contents' version when the first edit was made (useDocumentEdits captures it). The
  // server rejects a save made against an older one (409).
  const guard = useMemo(() => ({ baseVersion: doc?.version ?? 0 }), [doc?.version])
  const save = useCallback((next: TocGenerationOutput, saveGuard: { baseVersion: number }) => api.updateToc(label, { ...next, ...saveGuard }), [label])
  // A rejected save (409): the edits move onto what the book has now, or ask which side to keep (develop's TocView).
  const reload = useCallback(async () => {
    const latest = await api.getToc(label)
    if (!latest) throw new Error(t`Saved content is unavailable; your draft is retained`)
    queryClient.setQueryData(["books", label, "toc"], latest)
    return { doc: latest, guard: { baseVersion: latest.version ?? 0 } }
  }, [label, queryClient, t])
  const afterSave = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books", label, "toc"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "text-catalog"] }),
        queryClient.invalidateQueries({ queryKey: ["books", label, "step-status"] }),
      ]),
    [label, queryClient],
  )
  const noun = useMemo(() => ({ one: t`entry`, other: t`entries` }), [t])

  const edits = useDocumentEdits<TocGenerationOutput, TocEntry, { baseVersion: number }, { version: number }>({
    id: "toc",
    stage: "toc",
    doc,
    versionKey: String(doc?.version ?? "none"),
    getItems: getEntries,
    setItems: setEntries,
    keyOf: entryKey,
    isEqual: sameEntry,
    noun,
    guard,
    save,
    acknowledge: acknowledgeVersion,
    afterSave,
    reload,
    rebase: rebaseTocDraft,
    locked,
    lockedReason: t`Wait for the table of contents to finish generating.`,
    accent,
  })

  const { update, insert } = edits
  const shift = useCallback((id: string, delta: number) => update(id, (entry) => ({ ...entry, level: clampLevel(entry.level + delta) })), [update])
  const addAfter = useCallback(
    (afterId: string | null, level: number) => {
      const id = `toc_new_${Date.now()}`
      insert({ id, title: t`New entry`, sectionId: "", href: "", chapterId: "", level }, afterId ?? undefined)
      return id
    },
    [insert, t],
  )
  return { ...edits, shift, addAfter }
}

export type TocEdits = ReturnType<typeof useTocEdits>
