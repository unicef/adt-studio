import { Trans } from "@lingui/react/macro"

/** Canvas empty state for the stages that work on built pages (Quizzes, Read aloud, Sign language, Accessibility check). */
export function NoBuiltPagesYet() {
  return (
    <div className="grid min-h-[360px] place-items-center animate-in fade-in duration-300 motion-reduce:animate-none">
      <p className="max-w-sm text-center text-[13px] text-muted-foreground">
        <Trans>No built pages yet — run Storyboard first.</Trans>
      </p>
    </div>
  )
}
