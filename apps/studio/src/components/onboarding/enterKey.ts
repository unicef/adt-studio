/**
 * Whether Enter on this target should move the onboarding on. Fields keep their own Enter, and a focused
 * button or link already acts on it (Continue would otherwise advance twice and skip a step).
 */
export function enterAdvances(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true
  if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return false
  return !target.closest("button, a, [role=button]")
}
