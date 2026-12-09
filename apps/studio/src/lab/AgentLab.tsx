/* eslint-disable lingui/no-unlocalized-strings -- dev-only lab chrome, never shipped or translated */
import { useEffect } from "react"
import { DevToolbar, type LabControl } from "./DevToolbar"
import { ASSISTANT_IDS, setAssistantPrefs, useAssistantPrefs, type AssistantId } from "@/hooks/use-assistant-prefs"

/**
 * Dev-only: a floating bar that switches the saved personality, so every screen (Meet ADT, Add Book,
 * chat, Settings) can be checked with each one. Mounted from main.tsx in dev builds only (lazy, so it
 * never reaches the production bundle). `?agent=pirate` opens on that one; ←/→ steps through them,
 * ` hides the bar, `?toolbar=0` removes it for screenshots.
 */
const NAMES: Record<AssistantId, string> = {
  wizard: "Classic",
  nerdy: "Nerdy",
  emo: "Emo",
  rocker: "Rocker",
  singer: "Pop singer",
  skater: "Skater",
  painter: "Painter",
  pirate: "Pirate",
  karateka: "Karateka",
}

const CONTROLS: LabControl[] = [
  { key: "agent", label: "ADT", cycle: true, options: ASSISTANT_IDS.map((id) => ({ value: id, label: NAMES[id] })) },
]

function isId(value: string | null): value is AssistantId {
  return value !== null && (ASSISTANT_IDS as readonly string[]).includes(value)
}

export default function AgentLab() {
  const [prefs] = useAssistantPrefs()

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("agent")
    if (isId(fromUrl)) setAssistantPrefs({ assistant: fromUrl })
  }, [])

  const pick = (_key: string, value: string) => {
    if (!isId(value)) return
    setAssistantPrefs({ assistant: value })
    const url = new URL(window.location.href)
    url.searchParams.set("agent", value)
    window.history.replaceState(window.history.state, "", url)
  }

  return <DevToolbar controls={CONTROLS} values={{ agent: prefs.assistant }} onChange={pick} note="←/→ to step · ` to hide" />
}
