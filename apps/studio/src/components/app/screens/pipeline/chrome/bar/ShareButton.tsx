import { Link } from "@tanstack/react-router"
import { Trans, useLingui } from "@lingui/react/macro"
import { Globe, LoaderCircle } from "lucide-react"
import { useFeedbackBadge } from "@/components/publication-feedback/use-feedback-badge"
import { useShareRunning } from "@/hooks/use-publish-run-notice"
import { cn } from "@/lib/utils"
import { CommentCount } from "./CommentCount"

/**
 * The way to the book's Sharing screen, always there: a book can be shared at any moment. It carries the comments
 * waiting for the author, and turns while a share is on its way.
 */
export function ShareButton({ label, current }: { label: string; current: boolean }) {
  const { t } = useLingui()
  const waiting = useFeedbackBadge(label).unresolvedCount
  const running = useShareRunning(label)
  const waitingText = waiting === 0 ? null : waiting === 1 ? t`1 comment waiting for you` : t`${waiting} comments waiting for you`
  const words = [t`Share the book`, running ? t`Sharing is in progress` : null, waitingText].filter(Boolean).join(". ")
  const Icon = running ? LoaderCircle : Globe
  return (
    <Link
      to="/pipeline/$label/sharing"
      params={{ label }}
      search={{}}
      data-testid="bar-share"
      aria-label={words}
      aria-current={current ? "page" : undefined}
      title={words}
      className={cn(
        "flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-(--bar-tint) pr-3 pl-2 text-[13px] font-semibold text-(--bar-ink) ring-1 ring-(--bar-line) ring-inset transition-[background-color,color,box-shadow,scale] duration-300 ease-out hover:bg-(--bar-tint-hover) active:scale-[0.97] aria-[current=page]:bg-(--bar-tint-hover) aria-[current=page]:ring-[1.5px] aria-[current=page]:ring-(--bar-ink) max-lg:px-2 motion-reduce:transition-none motion-reduce:active:scale-100",
        "dark:bg-(--bar-tint-dark) dark:text-(--bar-ink-dark) dark:hover:bg-(--bar-tint-dark-hover) dark:aria-[current=page]:bg-(--bar-tint-dark-hover) dark:aria-[current=page]:ring-(--bar-ink-dark)",
        waiting > 0 && "pr-1.5",
      )}
    >
      <Icon aria-hidden className={cn("size-4", running && "motion-safe:animate-spin")} strokeWidth={2} />
      <span className="max-lg:hidden">
        <Trans>Share</Trans>
      </span>
      {waiting > 0 && <CommentCount count={waiting} />}
    </Link>
  )
}
