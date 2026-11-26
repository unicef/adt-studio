import { plural } from "@lingui/core/macro"
import { useLingui } from "@lingui/react/macro"
import { FileLock, FileWarning, Hourglass, KeyRound, TriangleAlert, type LucideIcon } from "lucide-react"
import { getStageLabelI18n } from "@/components/pipeline/pipeline-i18n"
import type { ProblemPage } from "@/components/app/screens/pipeline/steps/shared/problems/useDescribeProblem"
import type { OutcomeKind, OutcomeTone } from "./outcome"

/** What the raw error says, read from its English text (gap 3: no error codes yet). */
export type OutcomeCause = "busy" | "key" | "pdf" | "unknown"

export interface DescribedFailure {
  kind: Extract<OutcomeKind, "setup" | "failed" | "busy" | "partial">
  tone: OutcomeTone
  icon: LucideIcon
  cause: OutcomeCause
  /** Cause and scope are separate (gap 1): a 429 that names pages is still a partial failure with marks. */
  scope: "all" | "some"
  title: string
  body: string
  details: string | null
  pages: ProblemPage[]
  /** Page ids named in the text (some may not be in `known`). */
  ids: string[]
}

const PAGE_ID = /\bpg\d{3,}\b/g

export function causeOf(text: string): OutcomeCause {
  if (/\b429\b|rate.?limit|too many requests/i.test(text)) return "busy"
  if (/password/i.test(text)) return "pdf"
  if (/\b401\b|unauthori[sz]ed|invalid.{0,20}(api )?key|incorrect api key/i.test(text)) return "key"
  return "unknown"
}

export function pagesIn(text: string, known: readonly ProblemPage[]): { ids: string[]; pages: ProblemPage[] } {
  const ids = [...new Set(text.match(PAGE_ID) ?? [])]
  const pages = ids
    .map((id) => known.find((page) => page.pageId === id || (page.pageId.slice(2).match(/\d{3}/g) ?? ([] as string[])).includes(id.slice(2))))
    .filter((page, index, all): page is ProblemPage => !!page && all.indexOf(page) === index)
  return { ids, pages }
}

/** Stages whose failures can touch some pages and not others (design §5). The rest save once. */
const PAGE_STAGES = new Set(["extract", "sectioning", "storyboard", "captions", "speech"])

export function hasItemMarks(slug: string): boolean {
  return PAGE_STAGES.has(slug)
}

export function useOutcomeCopy() {
  const { t } = useLingui()
  /** "{n} pages couldn't be {done}", in the stage's own verb (§2.4). */
  const couldNotBe = (slug: string, n: number) => {
    switch (slug) {
      case "extract":
        return t`${plural(n, { one: "# page couldn't be read", other: "# pages couldn't be read" })}`
      case "sectioning":
        return t`${plural(n, { one: "# page couldn't be split into parts", other: "# pages couldn't be split into parts" })}`
      case "captions":
        return t`${plural(n, { one: "# page couldn't be described", other: "# pages couldn't be described" })}`
      case "speech":
        return t`${plural(n, { one: "# clip couldn't be recorded", other: "# clips couldn't be recorded" })}`
      case "speech-pages":
        return t`${plural(n, { one: "# page couldn't be recorded", other: "# pages couldn't be recorded" })}`
      case "validation":
        return t`${plural(n, { one: "# page couldn't be checked", other: "# pages couldn't be checked" })}`
      default:
        return t`${plural(n, { one: "# page couldn't be built", other: "# pages couldn't be built" })}`
    }
  }
  /** The text slot of a failed item ("Couldn't be described"). */
  const itemFailed = (slug: string) => {
    switch (slug) {
      case "extract":
        return t`Couldn't be read`
      case "sectioning":
        return t`Couldn't be split`
      case "captions":
        return t`Couldn't be described`
      case "speech":
        return t`Not recorded`
      case "storyboard":
        return t`Not built · old version`
      default:
        return t`Didn't finish`
    }
  }
  return { couldNotBe, itemFailed }
}

/**
 * Replaces `useDescribeProblem` for lab `failview` a/b: one failed run → one described failure, with the
 * copy of design §2.4. Never shows the raw text outside Details.
 */
export function useDescribeFailure() {
  const { t } = useLingui()
  const copy = useOutcomeCopy()
  return (
    slug: string,
    raw: string | null | undefined,
    known: readonly ProblemPage[],
    { hasOutput, total, done, failedItems }: { hasOutput: boolean; total?: number; done?: number; failedItems?: number },
  ): DescribedFailure => {
    const details = raw?.trim() || null
    const text = details ?? ""
    const cause = causeOf(text)
    const { ids, pages } = pagesIn(text, known)
    const stage = getStageLabelI18n(slug)
    const some = (PAGE_STAGES.has(slug) && ids.length > 0) || (failedItems ?? 0) > 0
    const base = { cause, details, pages, ids }

    if (cause === "pdf")
      return {
        ...base,
        kind: "setup",
        tone: "critical",
        icon: FileLock,
        scope: "all",
        title: t`This PDF is password-protected`,
        body: t`Remove the password from the PDF, then add the book again.`,
      }
    if (cause === "key")
      return {
        ...base,
        kind: "setup",
        tone: "critical",
        icon: KeyRound,
        scope: "all",
        title: t`The AI key was rejected`,
        body: t`Check the key in AI access, then run again.`,
      }
    if (some) {
      const n = failedItems && failedItems > 0 ? failedItems : ids.length
      // What is really kept: the done count when the page data knows it (gap 2), else the rest.
      const kept = done != null ? done : total != null ? Math.max(0, total - n) : null
      return {
        ...base,
        kind: "partial",
        tone: "attention",
        icon: FileWarning,
        scope: "some",
        // Read aloud names failed clips from its own data; page ids in the error are pages, not clips.
        title: copy.couldNotBe(slug === "speech" && !(failedItems && failedItems > 0) ? "speech-pages" : slug, n),
        body:
          kept === 0
            ? cause === "busy"
              ? t`The AI service was busy. Wait a minute, then try again.`
              : t`Nothing else was finished yet. Try again; if it keeps failing, open Details.`
            : cause === "busy"
              ? kept != null
                ? t`The AI service was busy. The ${plural(kept, { one: "# finished page is", other: "# finished pages are" })} kept.`
                : t`The AI service was busy. Everything that finished is kept.`
              : kept != null
                ? t`The other ${kept} are fine and kept.`
                : t`Everything else is fine and kept.`,
      }
    }
    if (cause === "busy")
      return {
        ...base,
        kind: "busy",
        tone: "attention",
        icon: Hourglass,
        scope: "all",
        title: t`The AI service is busy`,
        body: t`Too many requests at once. Wait a minute, then try again.`,
      }
    return {
      ...base,
      kind: "failed",
      tone: "critical",
      icon: TriangleAlert,
      scope: "all",
      title: t`${stage} didn't finish`,
      body: hasOutput ? t`You are seeing the results from before. Try again when you're ready.` : t`Nothing was changed. Try again; if it keeps failing, open Details.`,
    }
  }
}
