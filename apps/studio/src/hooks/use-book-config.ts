import { useQuery, useMutation, useQueryClient, useIsMutating } from "@tanstack/react-query"
import { api, type BookConfigResponse } from "@/api/client"
import { isRunConfirmationQuery } from "./run-confirmation-query"
import { invalidateTaskPromptReads } from "./task-prompt-query"
import { useLingui } from "@lingui/react/macro"
import { useCallback } from "react"
import { applyConfigPatch, useConfigDraft } from "./config-draft"

const configMutationKey = ["book-config-update"]

export function useBookConfigSaving(label: string) {
  return useIsMutating({
    mutationKey: configMutationKey,
    predicate: (mutation) => (mutation.state.variables as { label?: string } | undefined)?.label === label,
  }) > 0
}

export function useBookConfig(label: string) {
  const patch = useConfigDraft(label)?.patch
  const withDraft = useCallback((data: BookConfigResponse) => (patch ? { ...data, config: applyConfigPatch(data.config, patch) } : data), [patch])
  return useQuery({
    queryKey: ["book-config", label],
    queryFn: () => api.getBookConfig(label),
    enabled: !!label,
    select: withDraft,
  })
}

export function useUpdateBookConfig({ withReceipt = false } = {}) {
  const queryClient = useQueryClient()
  const { t } = useLingui()
  return useMutation({
    mutationKey: configMutationKey,
    mutationFn: async ({
      label,
      config,
      storyboardSettingsDraft,
      storyboardSettingsConfirmation,
    }: {
      label: string
      config: Record<string, unknown>
      storyboardSettingsDraft?: import("@adt/types").StoryboardSettingsDraft
      storyboardSettingsConfirmation?: import("@adt/types").StoryboardSettingsConfirmation
    }) => withReceipt ? api.updateBookConfigWithReceipt(label, config, storyboardSettingsDraft, storyboardSettingsConfirmation) : api.updateBookConfig(label, config),
    onMutate: async ({ label, config }) => {
      // Paint the saved settings straight away (the new pipeline screens read them back on the
      // next frame); a failed save rolls back to what was there.
      await queryClient.cancelQueries({ queryKey: ["book-config", label], exact: true })
      const previous = queryClient.getQueryData<BookConfigResponse>(["book-config", label])
      const painted = queryClient.setQueryData<BookConfigResponse>(["book-config", label], { config })
      return { previous, painted }
    },
    onError: (_error, { label }, context) => {
      // A save can succeed and still reject (onSuccess below). The verified config it seeded must stay:
      // roll back only while the cache still holds what onMutate painted.
      if (context && queryClient.getQueryData(["book-config", label]) !== context.painted) return
      if (context?.previous) {
        queryClient.setQueryData(["book-config", label], context.previous)
      } else {
        queryClient.removeQueries({ queryKey: ["book-config", label], exact: true })
      }
    },
    onSuccess: async (data, { label }) => {
      if ("activeConfig" in data && data.activeConfig) {
        // Stop pre-Save reads before publishing the receipt to both caches.
        // A delayed/failed GET must not reset acknowledged fields when the
        // caller clears its draft, nor overwrite them on its next Save.
        await Promise.all([
          queryClient.cancelQueries({ queryKey: ["book-config", label], exact: true }),
          queryClient.cancelQueries({ queryKey: ["debug", "config", label], exact: true }),
        ])
        queryClient.setQueryData(["book-config", label], { config: data.config })
        queryClient.setQueryData(["debug", "config", label], data.activeConfig)
      }
      if (("savedState" in data && data.savedState === "unavailable") || ("storyboardProtectionUnavailable" in data && data.storyboardProtectionUnavailable)) {
        // The write succeeded, but no caller may queue a follow-up operation
        // from an unavailable baseline. Verified config above may still seed
        // caches when only protection could not be read.
        throw new Error(t`Settings were saved. Review replacement again using the updated configuration and page window.`)
      }
    },
    onSettled: (data, _error, { label }) => {
      // These two projections seed subsequent config writes. Without a receipt,
      // keep neighboring controls pending until the authoritative reads settle.
      const authoritative = Promise.all([
        queryClient.invalidateQueries({ queryKey: ["book-config", label], exact: true }),
        queryClient.invalidateQueries({ queryKey: ["debug", "config", label], exact: true }),
      ])
      // Derived summaries may be slow. Refresh only this book and the Library;
      // request-owned confirmation reads are independent of these projections.
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ["books"], exact: true }),
        queryClient.invalidateQueries({ queryKey: ["books", label], predicate: query => !isRunConfirmationQuery(query) }),
        queryClient.invalidateQueries({ queryKey: ["book", label] }),
        queryClient.invalidateQueries({ queryKey: ["package-adt-status", label] }),
        queryClient.invalidateQueries({ queryKey: ["validation", "catalog", label] }),
        queryClient.invalidateQueries({ queryKey: ["debug"], predicate: query => query.queryKey[2] === label && query.queryKey[1] !== "config" }),
        // A task prompt read resolves its model from this config (SPEC-0011 C2).
        invalidateTaskPromptReads(queryClient, label),
      ])
      // The validated receipt already supplies both authoritative projections.
      return data && "activeConfig" in data && data.activeConfig ? undefined : authoritative
    },
  })
}
