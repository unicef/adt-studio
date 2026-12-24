export type GuideBlock =
  | { kind: "heading"; level: number; text: string }
  | { kind: "list"; ordered: boolean; items: string[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "code"; text: string }
  | { kind: "paragraph"; text: string }

/** Just enough Markdown for the agent guide: headings, lists, tables, fenced
 * code and inline code. The guide is ADT Studio's own template, so nothing
 * here renders HTML from the archive. */
export function parseGuide(markdown: string): GuideBlock[] {
  const blocks: GuideBlock[] = []
  const lines = markdown.replace(/<!--[\s\S]*?-->/g, "").split("\n")
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]
    if (!line.trim()) continue
    if (line.startsWith("```")) {
      const body: string[] = []
      while (++index < lines.length && !lines[index].startsWith("```")) body.push(lines[index])
      blocks.push({ kind: "code", text: body.join("\n") })
      continue
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line)
    if (heading) {
      blocks.push({ kind: "heading", level: heading[1].length, text: heading[2] })
      continue
    }
    if (line.startsWith("|")) {
      const rows: string[][] = []
      for (; index < lines.length && lines[index].startsWith("|"); index++) {
        const cells = lines[index].split("|").slice(1, -1).map((cell) => cell.trim())
        if (!cells.every((cell) => /^-+$/.test(cell))) rows.push(cells)
      }
      index--
      blocks.push({ kind: "table", rows })
      continue
    }
    const item = /^\s*(?:([-*])|(\d+)\.)\s+(.*)$/.exec(line)
    if (item) {
      const ordered = Boolean(item[2])
      const items: string[] = []
      for (; index < lines.length; index++) {
        const next = /^\s*(?:([-*])|(\d+)\.)\s+(.*)$/.exec(lines[index])
        if (next && Boolean(next[2]) === ordered) items.push(next[3])
        else if (lines[index].trim() && !next && /^\s{2,}/.test(lines[index])) items[items.length - 1] += ` ${lines[index].trim()}`
        else break
      }
      index--
      blocks.push({ kind: "list", ordered, items })
      continue
    }
    const paragraph: string[] = [line]
    while (index + 1 < lines.length && lines[index + 1].trim() && !/^(#|```|\||\s*(?:[-*]|\d+\.)\s)/.test(lines[index + 1])) {
      paragraph.push(lines[++index])
    }
    blocks.push({ kind: "paragraph", text: paragraph.join(" ") })
  }
  return blocks
}
