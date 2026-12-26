import { useId } from "react"
import { Settings2, Sparkles } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { cn } from "@/lib/utils"
import { AssistantPicker } from "@/components/wizard/auto/guided/shared/AssistantPicker/AssistantPicker"
import type { OnboardingStepProps } from "../steps"

/** The picker wears the onboarding's colours. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes
const TOKENS = "[--ap-fg:var(--ob-fg)] [--ap-muted:var(--ob-muted)] [--ap-surface:var(--ob-surface)] [--ap-row:var(--ob-row)] [--ap-bg:var(--ob-bg)] [--ap-border:var(--ob-border)] [--ap-border-strong:var(--ob-border-strong)] [--ap-focus-base:var(--ob-accent)]"

/**
 * "Meet ADT": the Settings → Appearance picker. Optional: Continue keeps the classic one. The tiles are
 * inputs, which the flow's Enter-to-Continue skips, so arrowing through the roster never jumps a step.
 */
export function AssistantScene(_props: OnboardingStepProps) {
  // "Meet ADT" names the roster; the rest of the heading describes it.
  const titleId = useId()
  return (
    <AssistantPicker
      labelId={titleId}
      className={cn("motion-safe:animate-onboarding-fade-in h-full w-full px-10 pb-5 pt-12", TOKENS)}
      heading={
        <>
          <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ob-accent-strong)]">
            <Sparkles className="h-4 w-4" strokeWidth={2.4} />
            <Trans>Your assistant</Trans>
          </div>
          <h2 id={titleId} className="text-balance text-[24px] font-semibold leading-[1.08] tracking-[-0.02em] text-[var(--ob-fg)]">
            <Trans>Meet ADT</Trans>
          </h2>
          <p className="mt-1 text-[12.5px] leading-snug text-[var(--ob-muted)]">
            <Trans>Pick its personality. ADT helps the same way whichever you pick.</Trans>
          </p>
        </>
      }
      footer={
        <p className="mt-3 text-[12px] leading-snug text-[var(--ob-muted)]">
          <Settings2 aria-hidden className="mr-1.5 inline h-3.5 w-3.5 -translate-y-px align-middle" />
          <Trans>You can change it later in Settings → Appearance.</Trans>
        </p>
      }
    />
  )
}
