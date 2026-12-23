export const RELEASE_VERSION_PATTERN =
  /^[vV]?(?<major>0|[1-9]\d*)\.(?<minor>0|[1-9]\d*)\.(?<patch>0|[1-9]\d*)(?:-(?<prerelease>(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+(?<buildmetadata>[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;

export function parseReleaseTag(value) {
  const match = value.trim().match(RELEASE_VERSION_PATTERN);
  if (!match) return null;
  const major = Number(match.groups.major);
  const minor = Number(match.groups.minor);
  const patch = Number(match.groups.patch);
  const prerelease =
    match.groups.prerelease == null
      ? null
      : match.groups.prerelease
          .split(".")
          .map((id) => (/^\d+$/.test(id) ? Number(id) : id));
  const numbers = [major, minor, patch, ...(prerelease ?? [])].filter(
    (part) => typeof part === "number",
  );
  if (!numbers.every(Number.isSafeInteger)) return null;
  return { major, minor, patch, prerelease };
}

export function compareCore(left, right) {
  return (
    left.major - right.major ||
    left.minor - right.minor ||
    left.patch - right.patch
  );
}

export function compareTagCores(left, right) {
  const a = parseReleaseTag(left);
  const b = parseReleaseTag(right);
  return a && b ? compareCore(a, b) : undefined;
}

export function previewPullRequestNumber(version) {
  const pre = parseReleaseTag(version)?.prerelease;
  if (!pre || pre.length > 2 || (pre.length === 2 && typeof pre[1] !== "number")) {
    return undefined;
  }
  const match = /^beta-pr-([1-9]\d*)$/.exec(pre[0]);
  const number = Number(match?.[1]);
  return Number.isSafeInteger(number) ? number : undefined;
}
