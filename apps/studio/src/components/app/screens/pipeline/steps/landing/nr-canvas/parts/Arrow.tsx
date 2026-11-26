/** The before → after arrow between the two hero cards, in the stage colour. */
export function Arrow() {
  return (
    <svg viewBox="0 0 48 24" fill="none" aria-hidden className="w-[70%] text-[color:var(--nr-ink)]">
      <path d="M2 12h42" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      <path d="m36 5 8 7-8 7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
