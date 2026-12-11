/** Stages where "ran and found nothing" is a state (§5). Sign language never runs; 0 problems is a pass. */
export function hasNothingState(slug: string): boolean {
  return !["sign-language", "validation"].includes(slug)
}
