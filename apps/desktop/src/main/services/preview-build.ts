import { previewPullRequestNumber } from "@root/scripts/release-tag.mjs";
import {
  compareReleaseVersions,
  fetchBetaReleaseCatalog,
  fetchGitHubReleaseByVersion,
  GITHUB_HEADERS,
  isNumberedBeta,
  type BetaRelease,
} from "./release-catalog";

export { previewPullRequestNumber };

const PULLS_URL = "https://api.github.com/repos/unicef/adt-studio/pulls";
const PR_LINK_URL = "https://github.com/unicef/adt-studio/pull";

export interface PullRequest {
  state: "open" | "merged" | "closed";
  mergedAt?: string;
  title?: string;
  author?: string;
}

export interface PreviewBuildStatus {
  version: string;
  pullRequest: { number: number; url: string; title?: string; author?: string };
  state: PullRequest["state"];
  shippedIn?: string;
  latestBeta?: string;
  /**
   * The PR is still open but no release of its staging line is published any
   * more (staging cleanup was run by hand, or the release was deleted), so this
   * build will never be offered an update again.
   */
  removed?: boolean;
}

export function parsePullRequest(value: unknown): PullRequest {
  const pr = (typeof value === "object" && value ? value : {}) as Record<
    string,
    unknown
  >;
  const user = pr.user as { login?: unknown } | undefined;
  const mergedAt = typeof pr.merged_at === "string" ? pr.merged_at : undefined;
  return {
    state: mergedAt ? "merged" : pr.state === "closed" ? "closed" : "open",
    mergedAt,
    title: typeof pr.title === "string" ? pr.title : undefined,
    author: typeof user?.login === "string" ? user.login : undefined,
  };
}

/**
 * Whether a release of this build's staging line is in the listed catalog. The
 * catalog is only the first page of GitHub releases, so "not listed" is not
 * proof the build is gone — see `ownReleaseGone`.
 */
function stagingLineListed(number: number, catalog: readonly BetaRelease[]): boolean {
  return catalog.some(
    (release) => previewPullRequestNumber(release.version) === number,
  );
}

/**
 * @param ownReleaseGone `true` only when GitHub confirmed this build's own
 *   release no longer exists. Unknown (a failed lookup) never reports removal.
 */
export function resolvePreviewBuildStatus(
  version: string,
  pullRequest: PullRequest,
  catalog: readonly BetaRelease[],
  ownReleaseGone = false,
): PreviewBuildStatus | null {
  const number = previewPullRequestNumber(version);
  if (number == null) return null;

  const numbered = catalog
    .filter((release) => isNumberedBeta(release.version))
    .sort((left, right) => compareReleaseVersions(left.version, right.version));

  return {
    version,
    pullRequest: {
      number,
      url: `${PR_LINK_URL}/${number}`,
      title: pullRequest.title,
      author: pullRequest.author,
    },
    state: pullRequest.state,
    shippedIn:
      pullRequest.state === "merged"
        ? numbered.find((release) => release.source?.prs.some((pr) => pr.number === number))
            ?.version
        : undefined,
    latestBeta: numbered.at(-1)?.version,
    removed:
      pullRequest.state === "open" &&
      ownReleaseGone &&
      !stagingLineListed(number, catalog),
  };
}

async function fetchPullRequest(number: number): Promise<PullRequest> {
  const response = await fetch(`${PULLS_URL}/${number}`, {
    headers: GITHUB_HEADERS,
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) {
    throw new Error(`GitHub pull request request failed (${response.status})`);
  }
  return parsePullRequest(await response.json());
}

export async function getPreviewBuildStatus(
  version: string,
): Promise<PreviewBuildStatus | null> {
  const number = previewPullRequestNumber(version);
  if (number == null) return null;
  const [catalog, pullRequest] = await Promise.all([
    fetchBetaReleaseCatalog(version).catch(() => undefined),
    fetchPullRequest(number),
  ]);
  // Without a catalog we cannot infer removal or recommend a switch.
  if (!catalog) return resolvePreviewBuildStatus(version, pullRequest, []);
  const ownReleaseGone =
    pullRequest.state === "open" && !stagingLineListed(number, catalog)
      ? await fetchGitHubReleaseByVersion(
          version,
          fetch,
          AbortSignal.timeout(5_000),
        ).then(
          (release) => release === undefined,
          () => false,
        )
      : false;
  return resolvePreviewBuildStatus(
    version,
    pullRequest,
    catalog,
    ownReleaseGone,
  );
}
