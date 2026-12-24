import { SHARING_HEX } from "@/components/app/screens/pipeline/sharing/sharingStage"

/** Develop's count of comments waiting for the author, in Sharing's colour. The words are beside it. */
export function CommentCount({ count }: { count: number }) {
  return (
    <span aria-hidden data-comment-count="" style={{ background: SHARING_HEX }} className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full px-1 text-[11px] leading-none font-bold text-white tabular-nums">
      {count > 99 ? "99+" : count}
    </span>
  )
}
