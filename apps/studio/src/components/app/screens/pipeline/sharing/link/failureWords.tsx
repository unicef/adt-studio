import type { ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import type { PublishFailure } from "@/hooks/use-book-publication"
import { publishFailureBody } from "@/components/pipeline/stages/publish/PublishErrorNotice"

/** Develop's words for a failed share, except the two that point at controls of the classic screen. */
export function failureBody(failure: PublishFailure): ReactNode {
  if (failure.code === "published_already")
    return <Trans>This book was already shared — another window may have done it. Go back to see the link it has.</Trans>
  if (failure.code === "export_failed")
    return (
      <Trans>
        Sharing starts by exporting the book, and that step didn't finish. Use Export at the top right to see what's wrong, then share again.
      </Trans>
    )
  return publishFailureBody(failure)
}
