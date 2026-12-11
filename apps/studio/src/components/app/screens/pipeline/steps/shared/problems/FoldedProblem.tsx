export interface ProblemRetry {
  run: () => void
  canRun: boolean
  reason?: string | null
}
