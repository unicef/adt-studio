import type { ReactNode } from "react"
import type { PageCommentsValue } from "@/components/app/screens/pipeline/canvas/comments/PageComments"
import { CommentReader } from "./CommentReader"

/**
 * Where an open comment is read: here in the Comments tab, in the place of the page's list. This is the only file that
 * decides it. For develop's card beside the pin, render only `children` here and `CommentReader` in `SectionPins`.
 */
export function CommentPlace({ comments, children }: { comments: PageCommentsValue; children: ReactNode }) {
  return comments.selected ? <CommentReader pin={comments.selected} comments={comments} /> : children
}
