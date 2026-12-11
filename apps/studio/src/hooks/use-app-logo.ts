import { useMemo } from "react"
import betaLogoSrc from "@/assets/update-icons/beta-512x512.png?url"
import { getReleaseChannel } from "@/components/updates/release-banner-utils"
import { useAppVersion } from "./use-app-version"

/** The logo for this app version (the beta one on the beta channel). */
export function appLogoSrc(version: string | null | undefined): string {
  return version && getReleaseChannel(version) === "beta" ? betaLogoSrc : "/logo.png"
}

export function useAppLogo(): string {
  const version = useAppVersion()
  return useMemo(() => appLogoSrc(version), [version])
}
