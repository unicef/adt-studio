import { useLingui } from "@lingui/react/macro"
import type { AdtImportUnreadableDetails } from "@/api/client"
import { languageName, type Issue, type Stat } from "./use-review-model"

/** The file an archive read error names, such as `manifest.json` or a page. */
function brokenFile(rawError: string): string | null {
  return rawError.match(/[\w./-]+\.(?:json|html|ya?ml)\b/)?.[0] ?? null
}

/** One entry per problem: a broken file can report several, one per "- " line
 * under a summary line. */
function readProblems(rawError: string, fallbackFile: string): Issue[] {
  const [summary, ...lines] = rawError.split("\n")
  const problems = lines.filter((line) => line.startsWith("- ")).map((line) => line.slice(2))
  const fallback = brokenFile(summary) ?? fallbackFile
  return (problems.length > 0 ? problems : [rawError]).map((text) => ({
    file: brokenFile(text) ?? fallback,
    code: "unreadable",
    text,
  }))
}

/** What the review says about an ADT export ADT Studio recognized but could not read. */
export function useUnreadableReview(details: AdtImportUnreadableDetails, rawError: string, fileName: string): {
  stats: Stat[]
  problems: Issue[]
  /** Some details show "—" because of the problem. */
  somethingMissing: boolean
} {
  const { t, i18n } = useLingui()
  const outputs = details.outputLanguages?.length ?? 0
  const source = details.sourceLanguage ? languageName(details.sourceLanguage, i18n.locale) : null
  const count = (value: number | null) => (value === null ? null : String(value))
  const stats: Stat[] = [
    { value: count(details.pageCount), label: t`Pages` },
    // Counted from the image files: the exact number of images used needs the
    // full read that failed.
    { value: count(details.imageCount), label: t`Image files` },
    { value: count(details.tocEntryCount), label: t`Contents entries` },
    {
      value: details.sourceLanguage?.toUpperCase() ?? null,
      label: source === null
        ? t`Language`
        : outputs === 0
          ? t`${source} only`
          : t`${source} + ${outputs} {outputs, plural, one {translation} other {translations}}`,
    },
  ]
  const somethingMissing = details.title === null
    || details.coverBase64 === null
    || stats.some((stat) => stat.value === null)
  return { stats, problems: readProblems(rawError, fileName), somethingMissing }
}
