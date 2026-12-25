import { useEffect, useRef, useState } from "react"
import { Undo2 } from "lucide-react"
import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import { Trans, useLingui } from "@lingui/react/macro"
import type { StoryboardConsent, StoryboardRevertStatus } from "@adt/types"
import { api } from "@/api/client"
import { toast } from "@/components/ui/sonner"
import { CascadeResetDialog } from "./CascadeResetDialog"

/** Server effective classification only: unknown and merge-invalidated stay unlabeled. */
const CLASSIFICATION_LABEL: Partial<Record<string, MessageDescriptor>> = {
  manual: msg`edited`,
  ai: msg`generated`,
}
export const storyboardVersionLabel = (classification: string | undefined) =>
  classification ? CLASSIFICATION_LABEL[classification] : undefined

/** Frozen at the deliberate click; never retargeted after an await or confirmation. */
interface RestoreRequest {
  readonly serial: number
  /** Rendered editor lifetime at the click; any later change, even back to equal values, is stale. */
  readonly lifetime: number
  readonly scopeKey: string
  readonly version: number
  readonly baseVersion: number
}

/**
 * SPEC-0002 web-rendering restore. Every restore route first reads one fresh
 * page-local protection snapshot and posts the exact chosen target, base and
 * that snapshot's consent. The server decides restore safety.
 */
export function useStoryboardRestore({
  enabled,
  bookLabel,
  itemId,
  currentVersion,
  dirty,
  saving,
  isBusy,
  restore,
  closeMenu,
}: {
  enabled: boolean
  bookLabel: string
  itemId: string
  currentVersion: number | null
  dirty: boolean
  saving: boolean
  /** True while the picker's existing restore operation owns the editor lock. */
  isBusy: () => boolean
  restore: (version: number, baseVersion: number, consent: StoryboardConsent) => Promise<void>
  /** Close the version popover before the confirmation opens. */
  closeMenu: () => void
}) {
  const { t } = useLingui()
  const scopeKey = JSON.stringify([bookLabel, itemId])
  const live = useRef({ scopeKey, currentVersion, dirty, saving, isBusy, restore })
  live.current = { scopeKey, currentVersion, dirty, saving, isBusy, restore }
  // Every rendered change of book/page/base/draft/saving starts a new lifetime.
  // No restore operation runs before the confirmation, so none of these is own.
  const lifetimeKey = JSON.stringify([scopeKey, currentVersion, dirty, saving])
  const lifetime = useRef({ key: lifetimeKey, epoch: 0 })
  if (lifetime.current.key !== lifetimeKey) lifetime.current = { key: lifetimeKey, epoch: lifetime.current.epoch + 1 }
  const serialRef = useRef(0)
  const loadRef = useRef(0)
  const [preparing, setPreparing] = useState(false)
  const [status, setStatus] = useState<{ scopeKey: string; base: number; value: StoryboardRevertStatus } | null>(null)
  const [pending, setPending] = useState<{ request: RestoreRequest; consent: StoryboardConsent; pageNumber: number } | null>(null)

  useEffect(() => {
    setStatus(null)
    setPending(null)
    setPreparing(false)
    return () => { serialRef.current++; loadRef.current++ }
  }, [scopeKey])

  const isCurrent = (request: RestoreRequest) => {
    const now = live.current
    return serialRef.current === request.serial && lifetime.current.epoch === request.lifetime && now.scopeKey === request.scopeKey
      && now.currentVersion === request.baseVersion && !now.dirty && !now.saving && !now.isBusy()
  }

  /** Availability only; it never mints the receipt used for a restore. */
  const loadStatus = async () => {
    if (!enabled || currentVersion == null) return
    const load = ++loadRef.current, key = scopeKey, base = currentVersion
    setStatus(null)
    try {
      const value = await api.getStoryboardRevertStatus(bookLabel, itemId)
      if (loadRef.current === load && live.current.scopeKey === key && live.current.currentVersion === base) setStatus({ scopeKey: key, base, value })
    } catch {
      // No action is shown when availability cannot be read.
    }
  }

  /** Abandon any in-flight snapshot read or open confirmation. */
  const cancel = () => {
    serialRef.current++
    setPending(null)
    setPreparing(false)
  }

  const request = async (version: number, confirm: boolean) => {
    const now = live.current
    if (!enabled || now.currentVersion == null || now.saving || now.isBusy()) return
    if (now.dirty) {
      toast.error(t`Save or discard your edits first`)
      return
    }
    const frozen: RestoreRequest = Object.freeze({ serial: ++serialRef.current, lifetime: lifetime.current.epoch, scopeKey: now.scopeKey, version, baseVersion: now.currentVersion })
    setPending(null)
    setPreparing(true)
    let snapshot: StoryboardRevertStatus
    try {
      snapshot = await api.getStoryboardRevertStatus(bookLabel, itemId, true)
    } catch {
      if (serialRef.current === frozen.serial) {
        setPreparing(false)
        if (isCurrent(frozen)) toast.error(t`Couldn't restore v${version}. Please try again.`)
      }
      return
    }
    if (serialRef.current !== frozen.serial) return
    setPreparing(false)
    if (!isCurrent(frozen)) return
    const protection = snapshot.protection
    const page = protection?.pages.length === 1 ? protection.pages[0] : undefined
    if (!protection || !page || page.pageId !== itemId || page.renderingVersion !== frozen.baseVersion) {
      toast.error(t`Couldn't restore v${version}. Please try again.`)
      return
    }
    const consent: StoryboardConsent = Object.freeze({ action: "restore" as const, inputReceipt: protection.inputReceipt, pages: [structuredClone(page)], sectionIds: [] })
    if (!confirm) {
      await live.current.restore(frozen.version, frozen.baseVersion, consent)
      return
    }
    setPending({ request: frozen, consent, pageNumber: page.pageNumber })
  }

  const confirmPending = () => {
    const chosen = pending
    setPending(null)
    if (!chosen || !isCurrent(chosen.request)) return
    void live.current.restore(chosen.request.version, chosen.request.baseVersion, chosen.consent)
  }

  // A confirmation from an older lifetime is abandoned and never reappears,
  // even after saving/dirty/base return to their earlier values.
  const pendingLive = pending != null && isCurrent(pending.request)
  useEffect(() => { if (pending && !pendingLive) cancel() })

  const visible = enabled && status && status.scopeKey === scopeKey && status.base === currentVersion ? status.value : null
  const action = !visible || visible.unavailable === "none" ? null : visible.unavailable === "unsafe" || visible.generatedVersion == null ? (
    <div className="flex flex-col gap-1 border-b px-3 py-2">
      <button type="button" disabled className="self-start rounded px-1.5 py-0.5 text-[11px] font-medium opacity-50 cursor-not-allowed">
        {t`Revert to last generated version`}
      </button>
      <p className="text-[10px] text-muted-foreground">
        {t`Earlier generated versions exist, but none can be safely restored with this page’s current sections and layout.`}
      </p>
    </div>
  ) : (
    <div className="border-b px-3 py-2">
      <button
        type="button"
        onClick={() => {
          closeMenu()
          void request(visible.generatedVersion!, true)
        }}
        className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors hover:bg-accent cursor-pointer"
      >
        <Undo2 className="h-3 w-3" />
        {t`Revert to last generated version`}
      </button>
    </div>
  )

  // Keep the server's page number through the dialog's closing animation.
  const lastPageNumber = useRef<number | undefined>(undefined)
  if (pending) lastPageNumber.current = pending.pageNumber
  const pageNumber = lastPageNumber.current
  const dialog = enabled ? (
    <CascadeResetDialog
      open={pendingLive}
      onOpenChange={(open) => { if (!open) cancel() }}
      affectedStages={[]}
      headerStageSlug="storyboard"
      title={<Trans>Revert manual edits on page {pageNumber}?</Trans>}
      description={<Trans>This restores the last generated version of this page. Your edited version stays in history. Other pages keep their edits. This page can be regenerated again.</Trans>}
      confirmLabel={<Trans>Revert manual edits</Trans>}
      confirmColorClass="bg-sky-600 hover:bg-sky-700"
      confirmIcon={Undo2}
      onConfirm={confirmPending}
    />
  ) : null

  return { preparing, loadStatus, request, cancel, action, dialog }
}
