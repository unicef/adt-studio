import { useCallback } from "react"
import { useQuery } from "@tanstack/react-query"
import { api, type ActiveConfigResponse, type LlmLogsParams } from "@/api/client"
import { applyConfigPatch, useConfigDraft } from "./config-draft"

export function useLlmLogs(label: string, params?: LlmLogsParams) {
  return useQuery({
    queryKey: ["debug", "llm-logs", label, params],
    queryFn: () => api.getLlmLogs(label, params),
    enabled: !!label,
  })
}

export function usePipelineStats(
  label: string,
  options?: { refetchInterval?: number | false }
) {
  return useQuery({
    queryKey: ["debug", "stats", label],
    queryFn: () => api.getPipelineStats(label),
    enabled: !!label,
    refetchInterval: options?.refetchInterval ?? false,
  })
}

export function useAccessibilityAssessment(label: string) {
  return useQuery({
    queryKey: ["debug", "accessibility", label],
    queryFn: () => api.getAccessibilityAssessment(label),
    enabled: !!label,
  })
}

export function useActiveConfig(label: string) {
  const patch = useConfigDraft(label)?.patch
  const withDraft = useCallback((data: ActiveConfigResponse) => (patch ? { ...data, merged: applyConfigPatch(data.merged, patch) } : data), [patch])
  return useQuery({
    queryKey: ["debug", "config", label],
    queryFn: () => api.getActiveConfig(label),
    enabled: !!label,
    select: withDraft,
  })
}

export function useVersionHistory(
  label: string,
  node: string,
  itemId: string,
  includeData?: boolean,
  options?: { enabled?: boolean }
) {
  return useQuery({
    queryKey: ["debug", "versions", label, node, itemId, includeData],
    queryFn: () => api.getVersionHistory(label, node, itemId, includeData),
    enabled: (options?.enabled ?? true) && !!label && !!node && !!itemId,
  })
}

export function useBookOutlineAudit(label: string) {
  return useQuery({
    queryKey: ["books", label, "book-outline"],
    queryFn: () => api.getBookOutline(label),
    enabled: !!label,
  })
}
