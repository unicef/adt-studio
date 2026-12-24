/** Two texts this short sit side by side on one line. */
const SHORT = 26

export function isShortPair(source: string, text: string): boolean {
  return source.length <= SHORT && text.length <= SHORT && !/\n/.test(source + text)
}
