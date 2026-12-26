import type { ReactNode } from "react"
import { Trans } from "@lingui/react/macro"
import { LandingPageWarning } from "@/components/pipeline/components/LandingPageWarning"
import { usePages } from "@/hooks/use-pages"
import { useStoryboardDesign } from "@/hooks/use-storyboard-design"
import { storyboardDesignNoticeKind, type StoryboardDesignNoticeKind } from "./lib/storyboard-design-notice"

function noticeTitle(kind: StoryboardDesignNoticeKind): ReactNode {
  switch (kind) {
    case "with-components":
      return <Trans>Some pages were made with the shared book design</Trans>
    case "without-components":
      return <Trans>The current pages were made without the shared book design</Trans>
    case "older-design":
      return <Trans>Some pages use an earlier book design</Trans>
  }
}

export function StoryboardDesignNotice({ bookLabel }: { bookLabel: string }) {
  const { data: pages } = usePages(bookLabel)
  const { data: current } = useStoryboardDesign(bookLabel)
  const kind = storyboardDesignNoticeKind(pages, current)
  if (!kind) return null
  return (
    <LandingPageWarning
      variant="cascade"
      title={noticeTitle(kind)}
      description={<Trans>Re-run Storyboard to apply the current setting to every page.</Trans>}
    />
  )
}