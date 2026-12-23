export interface ReleaseVersionCore {
  major: number;
  minor: number;
  patch: number;
}

export interface ReleaseVersion extends ReleaseVersionCore {
  prerelease: readonly (string | number)[] | null;
}

export declare const RELEASE_VERSION_PATTERN: RegExp;
export declare function parseReleaseTag(value: string): ReleaseVersion | null;
export declare function compareCore(
  left: ReleaseVersionCore,
  right: ReleaseVersionCore,
): number;
export declare function compareTagCores(left: string, right: string): number | undefined;
export declare function previewPullRequestNumber(version: string): number | undefined;
