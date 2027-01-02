import { useState, type ReactNode } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/sonner"
import type { PromptModelRegistrations } from "./usePromptModelRegistrations"

/**
 * What the user has to know or decide about the custom models: the list cannot
 * be read, its setup failed, a history copy stops every save, or an older
 * `.models.json` changed since. Nothing
 * is shown while all is well. With `setupOnly`, only what blocks a save.
 */
export function PromptModelsNotice({
  registrations,
  setupOnly = false,
}: {
  registrations: PromptModelRegistrations
  setupOnly?: boolean
}) {
  const { t } = useLingui()
  const [isBusy, setIsBusy] = useState(false)
  const { data, historyCopy, loadError } = registrations

  const run = async (action: () => Promise<unknown>, done?: string) => {
    setIsBusy(true)
    try {
      await action()
      if (done) toast.success(done)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Unable to save the list of custom models.`)
    } finally {
      setIsBusy(false)
    }
  }
  const retry = (action: () => Promise<unknown>) => (
    <Button type="button" variant="outline" size="sm" disabled={isBusy} onClick={() => void run(action)}>
      <Trans>Retry</Trans>
    </Button>
  )

  if (loadError) {
    return (
      <Notice role="alert" actions={retry(registrations.reload)}>
        <Trans>The list of custom models can't be read, so models can't be added or deleted.</Trans>{" "}
        {loadError.message}
      </Notice>
    )
  }
  if (!data) return null

  const { initialization, legacyChange, registrationRevision, registrationState } = data
  const canSave = registrationRevision !== null
  if (setupOnly && canSave && !historyCopy) return null

  // Before any list is saved, an unusable file is a failed setup, not a change.
  const change = !setupOnly && registrationState !== "absent" ? legacyChange : null
  const otherModels = change?.status === "changed" ? change.models.join(", ") : ""
  return (
    <>
      {historyCopy && (
        <Notice role="alert" actions={null}>
          <Trans>
            Settings can't be saved because the history copy <code className="break-all">{historyCopy.file}</code> holds a different revision than the one in use.
            To save again, stop every ADT Studio app or server that uses this books folder and back up the whole folder <code className="break-all">{historyCopy.folder}</code>.
            Then move every history file numbered {historyCopy.revision} or higher out of its history folder, keep those files with the backup, and reload Settings.
          </Trans>
        </Notice>
      )}
      {initialization && !(setupOnly && canSave) && (
        <Notice role="alert" actions={retry(registrations.initialize)}>
          {initialization.reason === "root-damaged" ? (
            <Trans>
              The record that identifies this books folder can't be read, so custom models can't be saved.
              Move this one file aside, then retry: <code className="break-all">{initialization.file}</code>
            </Trans>
          ) : initialization.reason === "legacy-malformed" ? (
            <Trans>
              The older list of custom models, <code>.models.json</code> in the prompts folder, isn't valid, so its models are missing here.
              Repair that file or move it aside, then retry. You can still save models; the original file is kept.
            </Trans>
          ) : initialization.reason === "legacy-too-large" ? (
            <Trans>
              The older list of custom models, <code>.models.json</code> in the prompts folder, is too large to read, so custom models can't be saved.
              Repair that file or move it aside, then retry.
            </Trans>
          ) : initialization.reason === "legacy-unreadable" ? (
            <Trans>
              The older list of custom models, <code>.models.json</code> in the prompts folder, can't be read, so custom models can't be saved.
              Make that file readable or move it aside, then retry.
            </Trans>
          ) : initialization.reason === "not-imported" ? (
            <Trans>The existing custom models are used, but they haven't been copied into your books folder yet.</Trans>
          ) : (
            <Trans>Custom models aren't set up for this books folder yet, so they can't be saved.</Trans>
          )}
        </Notice>
      )}
      {change && (
        <Notice
          role="status"
          actions={"sha256" in change && (
            <>
              <Button
                type="button" variant="outline" size="sm" disabled={isBusy || !canSave}
                onClick={() => void run(() => registrations.settle("keep-current"), t`Current list of custom models kept.`)}
              >
                <Trans>Keep current list</Trans>
              </Button>
              {change.status === "changed" && (
                <Button
                  type="button" variant="outline" size="sm" disabled={isBusy || !canSave}
                  onClick={() => void run(() => registrations.settle("use-other"), t`The other list of custom models is now used.`)}
                >
                  <Trans>Use the other list</Trans>
                </Button>
              )}
            </>
          )}
        >
          {change.status === "changed" ? (
            <>
              <Trans>
                <code>.models.json</code> in the prompts folder holds another list of custom models, for example from an older version of ADT Studio.
                Your current list is still used.
              </Trans>{" "}
              {otherModels
                ? <Trans>The other list: <span className="break-all font-mono">{otherModels}</span></Trans>
                : <Trans>The other list is empty.</Trans>}
            </>
          ) : change.status === "malformed" ? (
            <Trans>
              <code>.models.json</code> in the prompts folder was changed and isn't a valid list. Your current list is still used.
            </Trans>
          ) : change.status === "too-large" ? (
            <Trans>
              <code>.models.json</code> in the prompts folder is too large to read. Your current list is still used. Repair that file or move it aside.
            </Trans>
          ) : (
            <Trans>
              <code>.models.json</code> in the prompts folder can't be read. Your current list is still used. Make that file readable or move it aside.
            </Trans>
          )}
        </Notice>
      )}
    </>
  )
}

function Notice({ role, actions, children }: { role: "alert" | "status"; actions: ReactNode; children: ReactNode }) {
  return (
    <div role={role} className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-[12.5px] leading-5 text-amber-950">
      <p className="min-w-[240px] flex-1">{children}</p>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}
