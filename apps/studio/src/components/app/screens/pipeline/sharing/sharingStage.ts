import { STAGES } from "@/components/pipeline/stage-config"

/** Sharing's own colour: the bar, the badge on Share and the screen's selections. */
export const SHARING_HEX: string = STAGES.find((stage) => stage.slug === "publish")?.hex ?? "#4f46e5"

export const SHARING_TABS = ["link", "comments", "readers"] as const
export type SharingTab = (typeof SHARING_TABS)[number]
