import { msg } from "@lingui/core/macro"
import type { MessageDescriptor } from "@lingui/core"
import type { AssistantId } from "@/hooks/use-assistant-prefs"

/** Each personality's colour (the picker's card, frame and name plate) and its one-line vibe. */
interface Look {
  accent: string
  vibe: MessageDescriptor
}

export const LOOKS: Record<AssistantId, Look> = {
  wizard: { accent: "#6f9dff", vibe: msg`Classic and cheerful` },
  nerdy: { accent: "#7dffa0", vibe: msg`Curious, loves the details` },
  emo: { accent: "#c08cff", vibe: msg`Chill, a little moody` },
  rocker: { accent: "#ff6b4a", vibe: msg`Loud, bold, all in` },
  singer: { accent: "#a8d8ff", vibe: msg`Sparkly and sweet` },
  skater: { accent: "#a9a6ff", vibe: msg`Laid-back and fearless` },
  painter: { accent: "#ffd84a", vibe: msg`Creative and colourful` },
  pirate: { accent: "#ffc45c", vibe: msg`Bold treasure hunter` },
  karateka: { accent: "#7d8492", vibe: msg`Focused and disciplined` },
}
