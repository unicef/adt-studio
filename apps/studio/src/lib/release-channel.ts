export type ReleaseChannel = "stable" | "beta"

export function getReleaseChannel(version: string): ReleaseChannel {
  return version.toLowerCase().includes("-beta") ? "beta" : "stable"
}

let betaBuild: boolean | undefined

export function isBetaBuild(): boolean {
  if (betaBuild === undefined) {
    const version = typeof window === "undefined" ? undefined : window.api?.version
    betaBuild = version != null && getReleaseChannel(version) === "beta"
  }
  return betaBuild
}
