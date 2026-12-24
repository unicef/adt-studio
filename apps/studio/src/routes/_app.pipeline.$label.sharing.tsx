import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { STEP_PENDING_MS } from "@/components/app/screens/pipeline/shared/stageSwitch"
import { SharingScreen } from "@/components/app/screens/pipeline/sharing/SharingScreen"
import { SHARING_TABS, type SharingTab } from "@/components/app/screens/pipeline/sharing/sharingStage"

export interface SharingSearch {
  /** The open tab; the link's own when missing. */
  tab?: Exclude<SharingTab, "link">
}

export const Route = createFileRoute("/_app/pipeline/$label/sharing")({
  validateSearch: (search: Record<string, unknown>): SharingSearch => {
    const tab = SHARING_TABS.find((candidate) => candidate === search.tab)
    return tab && tab !== "link" ? { tab } : {}
  },
  component: SharingRoute,
  pendingMs: STEP_PENDING_MS,
})

function SharingRoute() {
  const { label } = Route.useParams()
  const { tab = "link" } = Route.useSearch()
  const navigate = useNavigate()
  return (
    <SharingScreen
      // Another book starts over: its answers, its run and its drafts are its own.
      key={label}
      label={label}
      tab={tab}
      onTab={(next) => void navigate({ to: "/pipeline/$label/sharing", params: { label }, search: next === "link" ? {} : { tab: next }, replace: true })}
    />
  )
}
