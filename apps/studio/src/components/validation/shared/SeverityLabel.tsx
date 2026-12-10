import { Trans } from "@lingui/react/macro"
import type { SourceSeverity } from "@adt/types"
import type { AccessibilitySeverity } from "@/lib/accessibility-summary"

/** The name of a severity: the accessibility checks' five, and the source assessment's three. */
export function SeverityLabel({ severity }: { severity: AccessibilitySeverity | SourceSeverity }) {
  switch (severity) {
    case "critical":
      return <Trans>Critical</Trans>
    case "serious":
      return <Trans>Serious</Trans>
    case "moderate":
      return <Trans>Moderate</Trans>
    case "minor":
      return <Trans>Minor</Trans>
    case "warning":
      return <Trans>Warning</Trans>
    case "info":
      return <Trans>Info</Trans>
    default:
      return <Trans>Unknown</Trans>
  }
}
