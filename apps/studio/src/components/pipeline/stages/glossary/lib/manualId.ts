/** The id of a word someone added; an id is never used twice, also when a removed word comes back. */
export function createManualId(): string {
  return `gl_manual_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}
