import path from "node:path"
import { z } from "zod"
import { BookLabel } from "@adt/types"

export const USAGE = `Usage: pnpm pipeline <label> <pdf-file> [options]

Arguments:
  label       Book label (used as directory name)
  pdf-file    Path to PDF file

Options:
  --start-page <n>    Start at page N (1-indexed)
  --end-page <n>      End at page N (inclusive)
  --books-dir <dir>   Books root directory (default: books)
  --concurrency <n>   Max parallel LLM calls (default: from config or 5)
  -h, --help          Show this help

Doctor (read-only compatibility check of existing books):
  pnpm pipeline doctor [books-dir] [--label <label>] [--json]
              Reports per book: schema version, stale lock files, rendered
              sections without a provable owner, duplicate text ids, and
              catalog ids that re-key on this version. Leaves book data unchanged.
              A connection held by another process returns BOOK_BUSY; retry after it closes.
              Exit code 0 = no findings, 1 = findings, 2 = a book could not be read.

Extract report (read-only account of what Extract produced and cost):
  pnpm pipeline extract-report [books-dir] [--label <label>] [--compare <label>]
                               [--json] [--csv pages|tasks] [--config <path>]
              Reports per book: text-layer coverage, extracted images (copies
              of an image on another page, repeats within a page), deterministic
              and model pruning, and every Extract LLM task's calls, cache hits,
              failures, tokens, latency and estimated cost. A cache miss is
              attributed against the calls made before the step's latest start;
              a book records no earlier start, so misses of older runs are
              listed as unattributed. --compare diffs two books of the same
              PDF. Leaves book data unchanged. Same exit codes as doctor.
              Its source section prints the book's latest source assessment:
              readiness, counts, the findings and the checks it could not run
              ("Not fully assessed on N pages"). Warnings and criticals count
              as findings (exit 1); partial coverage alone does not, so a
              script that needs full coverage reads summary.coverage in --json.
              An assessment of pages the book no longer has is named as out of
              date and sets no exit code.

Source assessment (append a version built from what the book stores):
  pnpm pipeline assess-source [books-dir] --label <label> [--config <path>]
              Studio's Reassess: re-extracts nothing and calls no model.
              Like opening the book in Studio, it first upgrades a book
              written by an older version.
              Refused for a book imported from an ADT, without pages, or
              whose extraction is not complete.
              Exit code 0 = a version was written, 1 = not assessed.`

const ParsedCliArgsSchema = z
  .object({
    label: BookLabel,
    pdfFile: z.string().min(1),
    startPage: z.coerce.number().int().positive().optional(),
    endPage: z.coerce.number().int().positive().optional(),
    booksDir: z.string().min(1).optional(),
    concurrency: z.coerce.number().int().positive().optional(),
  })
  .refine(
    (value) =>
      value.startPage === undefined ||
      value.endPage === undefined ||
      value.startPage <= value.endPage,
    {
      message: "--start-page must be less than or equal to --end-page",
      path: ["startPage"],
    }
  )

export interface ParsedCliArgs {
  label: string
  pdfPath: string
  startPage?: number
  endPage?: number
  booksRoot: string
  concurrency?: number
}

export function parseCliArgs(args: string[]): ParsedCliArgs {
  const positional: string[] = []
  let startPageRaw: string | undefined
  let endPageRaw: string | undefined
  let booksDirRaw: string | undefined
  let concurrencyRaw: string | undefined

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (arg === "--start-page") {
      if (args[i + 1] === undefined) {
        throw new Error("Missing value for --start-page")
      }
      startPageRaw = args[++i]
      continue
    }
    if (arg === "--end-page") {
      if (args[i + 1] === undefined) {
        throw new Error("Missing value for --end-page")
      }
      endPageRaw = args[++i]
      continue
    }
    if (arg === "--books-dir") {
      if (args[i + 1] === undefined) {
        throw new Error("Missing value for --books-dir")
      }
      booksDirRaw = args[++i]
      continue
    }
    if (arg === "--concurrency") {
      if (args[i + 1] === undefined) {
        throw new Error("Missing value for --concurrency")
      }
      concurrencyRaw = args[++i]
      continue
    }
    if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`)
    }
    positional.push(arg)
  }

  if (positional.length !== 2) {
    throw new Error("label and pdf-file are required")
  }

  const parsed = ParsedCliArgsSchema.safeParse({
    label: positional[0],
    pdfFile: positional[1],
    startPage: startPageRaw,
    endPage: endPageRaw,
    booksDir: booksDirRaw,
    concurrency: concurrencyRaw,
  })

  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join("; ")
    throw new Error(message)
  }

  return {
    label: parsed.data.label,
    pdfPath: path.resolve(parsed.data.pdfFile),
    startPage: parsed.data.startPage,
    endPage: parsed.data.endPage,
    booksRoot: path.resolve(parsed.data.booksDir ?? process.env.BOOKS_DIR ?? "books"),
    concurrency: parsed.data.concurrency,
  }
}
