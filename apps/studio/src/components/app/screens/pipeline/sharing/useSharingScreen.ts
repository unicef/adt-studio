import { useEffect, useState } from "react"
import { useBook } from "@/hooks/use-books"
import { publicationLifecycle, useBookPublication, useBookPublishRun } from "@/hooks/use-book-publication"
import { useAllProjectFeatures } from "@/hooks/use-export-features"
import { usePages } from "@/hooks/use-pages"
import { usePublishScreenPresence } from "@/hooks/use-publish-run-notice"
import { useSharingUpdate } from "@/hooks/use-sharing-update"
import { useElapsed } from "@/lib/elapsed"
import { useSharingLink } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import { useShareForm } from "@/components/pipeline/stages/publish/setup/useShareForm"

/** What the controls column shows. */
export type SharingView =
  | "loading"
  | "check-failed"
  | "link-missing"
  | "not-connected"
  | "setup"
  | "running"
  | "failed"
  | "live"
  | "stopped"
  | "ended"

/**
 * Everything the Sharing screen decides, away from how it is laid out: which view the book is in, the setup answers
 * (kept while a run goes, so one that fails hands them back), the run and the link.
 */
export function useSharingScreen(label: string) {
  const status = useBookPublication(label)
  const run = useBookPublishRun(label)
  usePublishScreenPresence(label)
  const book = useBook(label)
  const pages = usePages(label)
  const { toggleable } = useAllProjectFeatures(label)
  const form = useShareForm(toggleable, status.data?.record?.features?.comments)
  const link = useSharingLink(label, run)
  const update = useSharingUpdate()
  const [sharingAgain, setSharingAgain] = useState(false)

  const connected = status.data?.connected === true
  const lifecycle = publicationLifecycle(status.data)
  const live = lifecycle === "active" && link.url !== ""
  const linkOff = connected && (lifecycle === "revoked" || lifecycle === "expired")
  /** A link readers have, or had: its comments, readers and settings have a place on the screen. */
  const hasLink = live || (linkOff && !sharingAgain)
  /** The run ended and the link's own status is still on its way. */
  const settling = run.status === "done" && !hasLink && !status.isError
  /** It ended, but the link couldn't be read: what is known is from before the run, and would offer to share again. */
  const unread = run.status === "done" && !hasLink && status.isError
  const elapsedMs = useElapsed(run.status === "running" ? "running" : run.status === "done" ? "done" : "idle", run.startedAt)

  useEffect(() => {
    if (live) setSharingAgain(false)
  }, [live])

  const view: SharingView =
    run.status === "running" || settling
      ? "running"
      : run.status === "error"
        ? "failed"
        : status.isPending
          ? "loading"
          : !status.data || unread
            ? "check-failed"
            : live
              ? "live"
              : hasLink
                ? lifecycle === "revoked"
                  ? "stopped"
                  : "ended"
                : !connected
                  ? "not-connected"
                  : lifecycle === "active"
                    ? "link-missing"
                    : "setup"

  /** The pages are in and none is built, or every built one was left out: the shared copy would be empty. */
  const nothingToShare =
    pages.data !== undefined &&
    !pages.data.some((page) => page.hasRendering && (page.sectionCount === 0 || page.prunedSections.length < page.sectionCount))

  return {
    label,
    title: book.data?.title ?? label,
    view,
    hasLink,
    connected,
    form,
    link,
    run,
    elapsedMs,
    nothingToShare,
    /** The sharing service in the account is older than this Studio. */
    serviceOutdated: connected && update !== null,
    checking: status.isFetching,
    checkAgain: () => void status.refetch(),
    share: () => run.publish(form.toPublishOptions()),
    shareAgain: () => {
      run.reset()
      setSharingAgain(true)
    },
    /** Back from "Share again" to the link that is off. */
    backToLink: linkOff && sharingAgain ? () => setSharingAgain(false) : null,
    versions: status.data?.record?.versions?.length ?? 0,
  }
}

export type SharingScreenState = ReturnType<typeof useSharingScreen>
