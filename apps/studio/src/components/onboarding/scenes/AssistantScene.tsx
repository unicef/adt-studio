import { Settings2, Sparkles } from "lucide-react"
import { Trans } from "@lingui/react/macro"
import { AssistantPicker } from "@/components/wizard/auto/guided/shared/AssistantPicker/AssistantPicker"
import type { OnboardingStepProps } from "../steps"

/** The picker wears the onboarding's colours. */
// eslint-disable-next-line lingui/no-unlocalized-strings -- Tailwind classes
const TOKENS = "[--ap-fg:var(--ob-fg)] [--ap-muted:var(--ob-muted)] [--ap-surface:var(--ob-surface)] [--ap-row:var(--ob-row)] [--ap-bg:var(--ob-bg)] [--ap-border:var(--ob-border)] [--ap-border-strong:var(--ob-border-strong)] [--ap-focus:var(--ob-accent)]"

/**
 * "Meet ADT": pick ADT's personality, with the same picker as Settings -> Appearance (AssistantPicker),
 * where it can be changed later. Nothing is required: Continue keeps the classic one. Enter on a
 * focused tile does nothing (the flow's Enter = Continue skips inputs), so arrowing through the
 * roster never jumps a step.
 */
export function AssistantScene(_props: OnboardingStepProps) {
  return (
    <AssistantPicker
      className={`animate-onboarding-fade-in h-full w-full overflow-y-auto px-5 pb-5 pt-12 sm:overflow-visible sm:px-10 ${TOKENS}`}
      heading={
        <>
          <div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--ob-accent-strong)]">
            <Sparkles className="h-4 w-4" strokeWidth={2.4} />
            <Trans>Your assistant</Trans>
          </div>
          <h2 className="text-balance text-[24px] font-semibold leading-[1.08] tracking-[-0.02em] text-[var(--ob-fg)]">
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
