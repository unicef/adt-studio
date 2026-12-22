import type { Root } from "postcss"

export const READER_GLOBALS_CSS = "styles/globals.css"

const ALLOWED_IMPORT = /^(["'])(tailwindcss|tw-animate-css)\1$/
const MODULE_LOADING_AT_RULES = new Set(["plugin", "config", "source", "reference", "tailwind"])

export class ReaderStylesheetError extends Error {
  constructor(readonly problems: string[]) {
    super(`${READER_GLOBALS_CSS} is not allowed: ${problems.join("; ")}`)
  }
}

function problemsIn(root: Root): string[] {
  const problems: string[] = []
  root.walkAtRules((rule) => {
    const name = rule.name.toLowerCase()
    const line = rule.source?.start?.line
    const where = line ? ` (line ${line})` : ""
    const nameContinuesWithEscape = !rule.raws.afterName && rule.params.startsWith("\\")
    if (name.includes("\\") || nameContinuesWithEscape) {
      const written = nameContinuesWithEscape ? `${rule.name}${rule.params.split(/\s/, 1)[0]}` : rule.name
      problems.push(`escaped at-rule "@${written}"${where}`)
    } else if (MODULE_LOADING_AT_RULES.has(name)) {
      problems.push(`"@${rule.name}" can load code or files from disk${where}`)
    } else if (name === "import" && !ALLOWED_IMPORT.test(rule.params.trim())) {
      problems.push(`only @import "tailwindcss" and @import "tw-animate-css" are allowed, not @import ${rule.params}${where}`)
    }
  })
  return problems
}

export async function parseReaderStylesheet(css: string): Promise<Root> {
  const postcss = (await import("postcss")).default
  let root: Root
  try {
    root = postcss.parse(css)
  } catch (error) {
    throw new ReaderStylesheetError([error instanceof Error ? error.message : String(error)])
  }
  const problems = problemsIn(root)
  if (problems.length > 0) throw new ReaderStylesheetError(problems)
  return root
}
