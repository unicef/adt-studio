import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Trans, useLingui } from "@lingui/react/macro"
import { Loader2, Undo2 } from "lucide-react"
import { toast } from "sonner"
import { api, ApiError } from "@/api/client"
import { useDownstreamWithOutput } from "@/hooks/use-downstream-with-output"
import { invalidateStoryboardDependents } from "@/hooks/use-page-mutations"
import { CascadeResetDialog } from "../../components/CascadeResetDialog"

/** A shortcut to the existing guarded restore, without a history browser. */
export function RevertSectioningEdits({
  bookLabel,
  node = "page-sectioning",
  pageId,
  pageNumber,
  currentVersion,
  disabledReason,
  onBusyChange,
}: {
  bookLabel: string
  node?: "page-sectioning" | "web-rendering"
  pageId: string
  pageNumber: number
  currentVersion: number
  disabledReason?: string
  onBusyChange: (busy: boolean) => void
}) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const downstreamAffected = useDownstreamWithOutput(node === "web-rendering" ? "storyboard" : "sectioning")
  const scope = useMemo(() => ({}), [bookLabel, node, pageId])
  const currentScope = useRef(scope)
  currentScope.current = scope
  const [target, setTarget] = useState<{ version: number; baseVersion: number; scope: object; consent?: import("@adt/types").StoryboardConsent } | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [preparing, setPreparing] = useState(false)
  const prepareSerial = useRef(0)
  const inFlight = useRef(false)
  useLayoutEffect(() => { setTarget(null); setPreparing(false); ++prepareSerial.current }, [scope])
  const history = useQuery({
    queryKey: ["books", bookLabel, "page-revert", node, pageId, currentVersion],
    queryFn: async () => node === "web-rendering"
      ? { versions: [], storyboard: await api.getStoryboardRevert(bookLabel, pageId) }
      : { ...await api.getVersionHistory(bookLabel, node, pageId, true), storyboard: undefined },
  })
  // Only trust explicit AI authorship. After a rollback, a newer AI version
  // belongs to a different editing sequence and is not this edit's baseline.
  const generatedVersion = node === "web-rendering" ? history.data?.storyboard?.generatedVersion : history.data?.versions.reduce<number | null>((latest, entry) => {
    const data = entry.data
    return entry.version < currentVersion && data && typeof data === "object"
      && "source" in data && data.source === "ai"
      ? Math.max(latest ?? 0, entry.version)
      : latest
  }, null)
  const unavailableReason = disabledReason ?? (history.isPending
    ? t`Loading saved content…`
    : history.isError
      ? t`Could not load saved content.`
      : generatedVersion == null
        ? history.data?.storyboard?.unavailable === "unsafe"
          ? t`Earlier generated versions exist, but none can be safely restored with this page’s current sections and layout.`
          : t`No earlier AI-generated version is available for this page.`
        : undefined)

  const restore = async () => {
    if (target == null || target.scope !== currentScope.current || unavailableReason || inFlight.current) return
    inFlight.current = true
    setRestoring(true)
    onBusyChange(true)
    setTarget(null)
    try {
      if (node === "web-rendering") await api.restoreVersion(bookLabel, node, pageId, target.version, target.baseVersion, target.consent)
      else await api.restoreVersion(bookLabel, node, pageId, target.version, target.baseVersion)
      invalidateStoryboardDependents(queryClient, bookLabel)
      await queryClient.invalidateQueries({ queryKey: ["books", bookLabel] })
      await queryClient.invalidateQueries({ queryKey: ["editable-activities", bookLabel, pageId] })
      toast.success(t`Manual edits reverted for page ${pageNumber}`)
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        toast.error(t`This page changed or a run started. Your edits were kept. Try again.`)
        await queryClient.invalidateQueries({ queryKey: ["books", bookLabel] })
      } else {
        toast.error(t`Could not revert this page. Your edits were kept. Try again.`)
      }
    } finally {
      inFlight.current = false
      setRestoring(false)
      onBusyChange(false)
    }
  }

  return (
    <>
      <div className={node === "web-rendering" ? "flex min-w-0 max-w-72 flex-col items-start gap-1" : "flex flex-col items-start gap-1"}>
        <button
          type="button"
          className={`inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs disabled:opacity-50 disabled:cursor-not-allowed ${node === "web-rendering" ? "shrink-0 whitespace-nowrap hover:bg-white/10" : "hover:bg-accent"}`}
          disabled={!!unavailableReason || restoring || preparing}
          title={unavailableReason}
          onClick={async () => {
            if (generatedVersion == null) return
            if (node !== "web-rendering") { setTarget({ version: generatedVersion, baseVersion: currentVersion, scope }); return }
            const request = ++prepareSerial.current
            setPreparing(true)
            try {
              const latest = await api.getStoryboardRevert(bookLabel, pageId, true)
              if (currentScope.current !== scope || request !== prepareSerial.current) return
              const protection = latest.protection
              if (!protection || protection.pages.length !== 1 || protection.pages[0].pageId !== pageId || latest.generatedVersion == null) throw new Error("STORYBOARD_INPUT_CHANGED")
              setTarget({ version: latest.generatedVersion, baseVersion: currentVersion, scope, consent: { action: "restore", inputReceipt: protection.inputReceipt, pages: structuredClone(protection.pages), sectionIds: [] } })
            } catch {
              if (currentScope.current === scope && request === prepareSerial.current) toast.error(t`Could not load saved content.`)
            } finally {
              if (currentScope.current === scope && request === prepareSerial.current) setPreparing(false)
            }
          }}
        >
          {restoring || preparing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Undo2 className="h-3.5 w-3.5" />}
          <Trans>Revert manual edits</Trans>
        </button>
        {history.isError ? (
          <button type="button" className={node === "web-rendering" ? "text-xs text-white underline" : "text-xs text-muted-foreground underline"} onClick={() => void history.refetch()}>
            <Trans>Could not load saved content. Retry</Trans>
          </button>
        ) : history.isSuccess && generatedVersion == null ? (
          <p className={node === "web-rendering" ? "text-xs text-white" : "text-xs text-muted-foreground"}>{history.data?.storyboard?.unavailable === "unsafe" ? <Trans>Earlier generated versions exist, but none can be safely restored with this page’s current sections and layout.</Trans> : <Trans>No earlier AI-generated version is available for this page.</Trans>}</p>
        ) : null}
      </div>
      <CascadeResetDialog
        open={target != null && target.scope === scope}
        onOpenChange={(open) => { if (!open) setTarget(null) }}
        affectedStages={downstreamAffected}
        headerStageSlug={node === "web-rendering" ? "storyboard" : "sectioning"}
        title={<Trans>Revert manual edits on page {pageNumber}?</Trans>}
        description={node === "web-rendering" ? <Trans>This restores the newest earlier generated Storyboard version of this page. Your edited version stays in history. Other pages keep their edits. This page can be regenerated again.</Trans> : <Trans>This restores the last generated sectioning for this page. Your edited version stays in history. Other pages keep their edits. Replacing this page later requires a separate confirmation.</Trans>}
        confirmLabel={<Trans>Revert manual edits</Trans>}
        confirmColorClass="bg-sky-600 hover:bg-sky-700"
        confirmIcon={Undo2}
        confirmDisabledReason={unavailableReason}
        onConfirm={() => void restore()}
      />
    </>
  )
}
