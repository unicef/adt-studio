import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBetaReleaseCatalog,
  type GitHubRelease,
} from "./release-catalog";
import {
  getPreviewBuildStatus,
  parsePullRequest,
  previewPullRequestNumber,
  resolvePreviewBuildStatus,
  type PullRequest,
} from "./preview-build";

const PREVIEW = "0.7.6-beta-pr-771";
const MERGED: PullRequest = {
  state: "merged",
  mergedAt: "2026-08-11T07:15:23Z",
  title: "Onboarding redesign",
  author: "Eliezir",
};

function release(tagName: string, releaseDate: string, prs?: number[]): GitHubRelease {
  return {
    tagName,
    draft: false,
    releaseDate,
    assets: [{ name: "latest.yml" }],
    source: prs && {
      prs: prs.map((number) => ({
        number,
        url: `https://github.com/unicef/adt-studio/pull/${number}`,
      })),
    },
  };
}

function status(pullRequest: PullRequest, releases: GitHubRelease[], ownReleaseGone = true) {
  return resolvePreviewBuildStatus(
    PREVIEW,
    pullRequest,
    createBetaReleaseCatalog(releases, PREVIEW, "win32"),
    ownReleaseGone,
  );
}

describe("previewPullRequestNumber", () => {
  it("reads the PR number from a staging version only", () => {
    expect(previewPullRequestNumber("0.8.1-beta-pr-867")).toBe(867);
    expect(previewPullRequestNumber("v0.8.1-beta-pr-867")).toBe(867);
    expect(previewPullRequestNumber("0.8.0-beta.1")).toBeUndefined();
    expect(previewPullRequestNumber("0.8.0")).toBeUndefined();
  });
});

describe("resolvePreviewBuildStatus", () => {
  it("is null for anything but a staging build", () => {
    expect(resolvePreviewBuildStatus("0.8.0-beta.1", MERGED, [])).toBeNull();
  });

  it("reports an open PR and the newest numbered beta", () => {
    expect(
      status({ state: "open" }, [
        release("v0.7.5-beta.2", "2026-08-11T08:00:00Z"),
        release("v0.7.6-beta.1", "2026-08-19T00:00:00Z"),
      ]),
    ).toMatchObject({
      state: "open",
      pullRequest: { number: 771, url: "https://github.com/unicef/adt-studio/pull/771" },
      latestBeta: "0.7.6-beta.1",
      shippedIn: undefined,
    });
  });

  it("reports a removed preview only while its PR is open and no build of it is listed", () => {
    const beta = release("v0.7.6-beta.1", "2026-08-19T00:00:00Z");
    expect(status({ state: "open" }, [beta])?.removed).toBe(true);
    expect(
      status({ state: "open" }, [beta, release(PREVIEW, "2026-08-10T00:00:00Z")])?.removed,
    ).toBe(false);
    // A rebuild replaced this build: not removed, the update prompt offers it.
    expect(
      status({ state: "open" }, [beta, release(`${PREVIEW}.2`, "2026-08-12T00:00:00Z")])?.removed,
    ).toBe(false);
    // Another PR's preview does not count.
    expect(
      status({ state: "open" }, [beta, release("0.7.6-beta-pr-7710", "2026-08-12T00:00:00Z")])
        ?.removed,
    ).toBe(true);
    // Cleanup after a merge or close is expected, and reported as that instead.
    expect(status(MERGED, [beta])?.removed).toBe(false);
    // Not on the first page of releases, but GitHub still has it (or couldn't say).
    expect(status({ state: "open" }, [beta], false)?.removed).toBe(false);
  });

  it("names the first beta whose PR list includes the merge", () => {
    expect(
      status(MERGED, [
        release("v0.7.5-beta.2", "2026-08-11T08:00:00Z", [760]),
        release("v0.7.6-beta.1", "2026-08-19T00:00:00Z", [771]),
      ])?.shippedIn,
    ).toBe("0.7.6-beta.1");
  });

  it("never assumes a missing or truncated PR list proves shipment", () => {
    const full = Array.from({ length: 10 }, (_, index) => 700 + index);
    for (const prs of [undefined, [], full, [760]]) {
      expect(status(MERGED, [release("v0.7.5-beta.2", "2026-08-11T08:00:00Z", prs)])?.shippedIn)
        .toBeUndefined();
    }
  });
});

describe("getPreviewBuildStatus", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps PR status without inferring removal when the catalog fails", async () => {
    const request = vi.fn(async (url: string) =>
      url.endsWith("/pulls/771")
        ? Response.json({ state: "open", title: "Still testing" })
        : new Response(null, { status: 403 }),
    );
    vi.stubGlobal("fetch", request);
    expect(await getPreviewBuildStatus(PREVIEW)).toMatchObject({
      state: "open",
      pullRequest: { title: "Still testing" },
      removed: false,
      latestBeta: undefined,
    });
    expect(request).toHaveBeenCalledTimes(2);
  });
});

describe("parsePullRequest", () => {
  it("reads open, merged and closed pull requests", () => {
    expect(
      parsePullRequest({
        state: "closed",
        merged_at: "2026-08-11T07:15:23Z",
        base: { ref: "develop" },
        title: "Onboarding redesign",
        user: { login: "Eliezir" },
      }),
    ).toEqual(MERGED);
    expect(parsePullRequest({ state: "closed", merged_at: null }).state).toBe("closed");
    expect(parsePullRequest({ state: "open" }).state).toBe("open");
  });

  it("reports a merge into another branch without assuming shipment", () => {
    expect(
      parsePullRequest({
        state: "closed",
        merged_at: "2026-08-11T07:15:23Z",
        base: { ref: "eliezir/parent-feature" },
      }),
    ).toMatchObject({ state: "merged", mergedAt: MERGED.mergedAt });
  });
});
