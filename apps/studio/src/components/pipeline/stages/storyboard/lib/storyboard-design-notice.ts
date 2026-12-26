import type { StoryboardDesignResponse } from "@adt/types"
import type { PageSummaryItem } from "@/api/client"

export type StoryboardDesignNoticeKind = "with-components" | "without-components" | "older-design"

export function storyboardDesignNoticeKind(
  pages: PageSummaryItem[] | undefined,
  current: StoryboardDesignResponse | undefined,
): StoryboardDesignNoticeKind | null {
  const rendered = (pages ?? []).filter((page) => page.hasRendering)
  if (!current || rendered.length === 0) return null
  const used = new Set(rendered.flatMap((page) => page.storyboardDesignFingerprints))
  if (current.availability !== "available") return used.size > 0 ? "with-components" : null
  if (used.size === 0) return current.isPart && !current.design ? null : "without-components"
  const older = [...used].some((fingerprint) => fingerprint !== current.design?.fingerprint)
  return older ? "older-design" : null
}