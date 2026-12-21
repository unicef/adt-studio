import type { ReleaseVersion, ReleaseVersionCore } from "./release-tag.mjs";
export { type ReleaseVersion, type ReleaseVersionCore, RELEASE_VERSION_PATTERN, parseReleaseTag, compareCore } from "./release-tag.mjs";
export declare function isBetaVersion(version: ReleaseVersion): boolean;
export declare function betaNumberOf(version: ReleaseVersion): number | null;
export declare function compareReleaseVersions(
  left: ReleaseVersion,
  right: ReleaseVersion,
): number;
export declare function formatCore(version: ReleaseVersionCore): string;
export declare function listGitTags(): string[];
