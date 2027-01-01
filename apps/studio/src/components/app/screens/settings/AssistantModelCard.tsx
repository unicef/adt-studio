import { useEffect, useState } from "react"
import { Trans, useLingui } from "@lingui/react/macro"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { MessagesSquare } from "lucide-react"
import { api } from "@/api/client"
import { ModelSelect, type ModelGroup } from "@/components/pipeline/components/ModelSelect"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/sonner"
import { normalizeQualifiedModelInput } from "@/lib/model-id"
import { SETTINGS_ANCHORS } from "./nav"
import { isChosen, refreshModelChoiceReads, useModelChoiceErrorMessage, useModelChoices, useServerSyncedDraft } from "./modelChoices"

export function AssistantModelCard({ groups }: { groups: ModelGroup[] }) {
  const { t } = useLingui()
  const queryClient = useQueryClient()
  const query = useQuery({ queryKey: ["setup-assistant-model"], queryFn: api.getSetupAssistantModel })
  const saved = query.data?.model ?? ""
  const [draft, setDraft] = useState("")
  const syncDraft = useServerSyncedDraft(draft, setDraft)
  // A refetch after a conflict, reset or save elsewhere never replaces an edit.
  useEffect(() => { if (query.data) syncDraft(saved) }, [query.data, saved, syncDraft])
  const errorMessage = useModelChoiceErrorMessage()
  const choices = useModelChoices()
  const mutation = useMutation({
    // Empty is an explicit choice of the default LLM; Reset removes the choice.
    mutationFn: () => api.updateSetupAssistantModel(draft.trim() ? normalizeQualifiedModelInput(draft) : null, query.data?.choices.revision ?? 0),
    onSuccess: async (result) => {
      queryClient.setQueryData(["setup-assistant-model"], result)
      await refreshModelChoiceReads(queryClient)
      toast.success(t`Assistant model saved`)
    },
    onError: async (error) => {
      await refreshModelChoiceReads(queryClient)
      toast.error(errorMessage(error, t`Couldn't save the assistant model`))
    },
  })
  const chosen = isChosen(query.data?.choices, "setup_assistant_model")
  const dirty = draft.trim() !== saved
  const busy = query.isLoading || mutation.isPending || choices.isResetting

  return (
    <section id={SETTINGS_ANCHORS.assistantModel} aria-label={t`Add Book assistant`} className="mt-3 scroll-mt-24 rounded-2xl border bg-card p-[18px] shadow-sm">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-[11px] bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400">
          <MessagesSquare className="size-[19px]" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold">
            <Trans>Add Book assistant</Trans>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            <Trans>Answers your questions when the assistant can&apos;t pick a page layout on its own. Leave empty to use the default LLM.</Trans>
          </p>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-[240px] flex-1">
          <label htmlFor="app-setup-assistant-model" className="mb-1.5 block text-[12.5px] font-medium">
            <Trans>Model</Trans>
          </label>
          <ModelSelect
            inputId="app-setup-assistant-model"
            value={draft}
            onChange={setDraft}
            placeholder={query.data ? t`Default LLM (${query.data.defaultModel})` : t`Default LLM`}
            groups={groups}
            inputClassName="h-10 font-mono text-[13px]"
            disabled={busy}
            commitOnInput
          />
        </div>
        <Button type="button" onClick={() => mutation.mutate()} disabled={busy || !dirty}>
          {mutation.isPending ? <Trans>Saving...</Trans> : <Trans>Save changes</Trans>}
        </Button>
        {chosen && (
          <Button type="button" variant="outline" onClick={() => choices.reset(["setup_assistant_model"])} disabled={busy}>
            <Trans>Use shipped default</Trans>
          </Button>
        )}
      </div>
      <p className="mt-2 text-[12px] text-muted-foreground">
        {chosen ? <Trans>Your choice. It stays when ADT Studio updates.</Trans> : <Trans>Shipped default.</Trans>}
      </p>
      {query.isError && (
        <p role="alert" className="mt-3 text-[12.5px] text-destructive">
          <Trans>Unable to load the assistant model.</Trans>
        </p>
      )}
    </section>
  )
}
