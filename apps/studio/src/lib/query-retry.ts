import { apiErrorCode } from "@/api/client"

/**
 * The app's query retry rule: one retry for a failed read, none for an error a retry cannot
 * change. Unreadable book history (`HISTORY_REPAIR_REQUIRED`, `HISTORY_RECOVERY_*`) stays until
 * the book's history is recovered, so retrying it only repeats the same 409.
 */
export function retryQuery(failureCount: number, error: unknown): boolean {
  if (isLastingHistoryError(error)) return false
  return failureCount < 1
}

/** A read that failed because the book's saved history is unreadable or needs recovery. */
export function isLastingHistoryError(error: unknown): boolean {
  const code = apiErrorCode(error)
  return code !== null && code.startsWith("HISTORY_")
}
