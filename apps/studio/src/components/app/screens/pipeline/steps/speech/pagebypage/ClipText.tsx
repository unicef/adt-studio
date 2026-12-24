import { useMemo } from "react"
import type { WordTimestampEntry } from "@/api/client"
import { buildDisplayWordSegments, mapTimedWordsToDisplayWords } from "@/components/pipeline/stages/languages/lib/speech-highlight-alignment"
import { cn } from "@/lib/utils"

/**
 * A clip's text. While it plays and has word timing, the word being said is in the stage colour and underlined
 * (the other words keep their look, so nothing moves).
 */
export function ClipText({ text, timestamps, time, active, before, className }: { text: string; timestamps?: WordTimestampEntry; time: number; active: boolean; /** What the text is, before it ("Picture description."). */ before?: string; className?: string }) {
  const segments = useMemo(() => (active && timestamps ? buildDisplayWordSegments(text) : null), [active, timestamps, text])
  const mapping = useMemo(() => (active && timestamps ? mapTimedWordsToDisplayWords(text, timestamps.words) : null), [active, timestamps, text])
  if (!segments || !mapping || !timestamps) return <p className={className}>{before}{text}</p>
  const spoken = new Set<number>()
  timestamps.words.forEach((word, index) => {
    if (time >= word.start && time < word.end) for (const at of mapping[index] ?? []) spoken.add(at)
  })
  return (
    <p className={className}>
      {before}
      {segments.map((segment, index) =>
        segment.wordIndex !== null && spoken.has(segment.wordIndex) ? (
          <span key={index} className={cn("text-[color:var(--chrome-hex)] underline decoration-2 underline-offset-[3px]")}>
            {segment.text}
          </span>
        ) : (
          segment.text
        ),
      )}
    </p>
  )
}
