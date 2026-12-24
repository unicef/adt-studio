import { Trans, useLingui } from "@lingui/react/macro"
import { CloudOff, UsersRound } from "lucide-react"
import { RelativeTime } from "@/components/publication-feedback/RelativeTime"
import type { DashReader, DashStatus } from "@/components/pipeline/stages/publish/dashboard/dashboard-data"
import { initialOf } from "@/components/pipeline/stages/publish/dashboard/helpers"
import { formatPublishDate } from "@/components/pipeline/stages/publish/expiry-options"
import { BlockTitle, Small } from "../link/parts"
import { EmptyState } from "../EmptyState"

/** Everybody who gave a name at the link, the last to join first. */
export function ReadersList({ readers, status, comments }: { readers: readonly DashReader[]; status: DashStatus; comments: boolean }) {
  const { i18n } = useLingui()
  const sorted = [...readers].sort((a, b) => Date.parse(b.joinedAt) - Date.parse(a.joinedAt))
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 flex-col gap-1">
        <h3 id="sharing-readers-title" className="text-[16px] font-semibold text-foreground">
          <Trans>Everyone who joined</Trans>
        </h3>
        <Small>
          <Trans>Only people who typed a name are listed — somebody can read the book without appearing here.</Trans>
        </Small>
      </div>
      {status === "loading" ? (
        <div role="status" className="flex flex-col gap-3 pt-2 motion-safe:animate-pulse">
          <span className="sr-only">
            <Trans>Loading readers</Trans>
          </span>
          {[0, 1, 2].map((row) => (
            <span key={row} aria-hidden className="h-11 rounded-lg bg-muted" />
          ))}
        </div>
      ) : status === "error" ? (
        <EmptyState icon={CloudOff} title={<Trans>Can't reach the list of readers</Trans>} body={<Trans>The sharing service isn't answering. The list comes back here once it does.</Trans>} />
      ) : sorted.length === 0 ? (
        <EmptyState icon={UsersRound} title={<Trans>Nobody has joined yet</Trans>} body={<Trans>Readers appear here once they open the link and give a name.</Trans>} />
      ) : (
        <div className="min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:thin]" tabIndex={0} role="region" aria-labelledby="sharing-readers-title">
          <table className="w-full border-collapse text-left text-[14px]">
            <thead className="sticky top-0 z-10 bg-background text-[13px] text-muted-foreground">
              <tr className="[&>th]:border-b [&>th]:py-2 [&>th]:pr-4 [&>th]:font-medium">
                <th scope="col">
                  <Trans>Reader</Trans>
                </th>
                <th scope="col">
                  <Trans>Joined</Trans>
                </th>
                <th scope="col" className="text-right">
                  <Trans>Comments</Trans>
                </th>
                <th scope="col" className="pl-4">
                  <Trans>Last comment</Trans>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((reader) => (
                <tr key={reader.id} className="[&>*]:border-b [&>*]:py-2.5 [&>*]:pr-4">
                  <th scope="row" className="font-normal">
                    <span className="flex min-w-0 items-center gap-3">
                      <Avatar name={reader.name} color={reader.color} />
                      <span dir="auto" className="min-w-0 font-semibold break-words text-foreground">
                        {reader.name}
                      </span>
                    </span>
                  </th>
                  <td className="whitespace-nowrap text-muted-foreground" title={formatPublishDate(reader.joinedAt, i18n.locale)}>
                    <RelativeTime iso={reader.joinedAt} />
                  </td>
                  <td className="text-right text-foreground tabular-nums">{reader.commentCount}</td>
                  <td className="pl-4 whitespace-nowrap text-muted-foreground">
                    {reader.commentCount > 0 && reader.lastCommentAt ? <RelativeTime iso={reader.lastCommentAt} /> : <Trans>No comments yet</Trans>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!comments && status === "ready" && (
        <div className="shrink-0">
          <BlockTitle>
            <Trans>Comments are off for this link</Trans>
          </BlockTitle>
          <Small>
            <Trans>Readers can't leave comments. Turn them on in Link settings.</Trans>
          </Small>
        </div>
      )}
    </div>
  )
}

export function Avatar({ name, color }: { name: string; color: string }) {
  return (
    <span
      aria-hidden
      style={{ "--reader": color } as React.CSSProperties}
      className="grid size-8 shrink-0 place-items-center rounded-full bg-[color-mix(in_oklab,var(--reader)_16%,var(--background))] text-[13px] font-semibold text-[color-mix(in_oklab,var(--reader)_60%,black)] dark:text-[color-mix(in_oklab,var(--reader)_45%,white)]"
    >
      {initialOf(name)}
    </span>
  )
}
