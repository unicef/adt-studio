import { createHash } from "node:crypto"

import {
  captureQuizPresentation,
  quizPresentationDiffersFromStudio,
  resolveQuizPresentation,
} from "@adt/pipeline"
import { createBookStorage, type Storage } from "@adt/storage"
import {
  QUIZ_PRESENTATION_NODE,
  QuizPresentation,
  type QuizGenerationOutput,
  type QuizPresentationRefusal,
  parseBookLabel,
  resolveQuizId,
  withResolvedQuizIds,
} from "@adt/types"

import { readAdtBundle } from "./bundle-reader.js"
import {
  ImportedAdtSourceError,
  bookDirFor,
  isImportedAdtProject,
  readImportedAdtCurrent,
  readImportedAdtSourceArchive,
} from "./source.js"

/**
 * An imported quiz's kept design (SPEC-0030): read from the stored source
 * archive on opt-in, stored as a versioned `quiz-presentation` node per quiz,
 * and rendered on Studio's own quiz markup at export and Preview.
 */

export type QuizDesignState = "kept" | "studio" | "none"

export interface QuizDesignItem {
  quizId: string
  afterPageId: string
  state: QuizDesignState
  /** Whether the source archive has a design this quiz can keep. */
  keepable: boolean
  /** Why it can't, when it can't. */
  reason: QuizPresentationRefusal | null
  /** The quiz whose kept design this quiz replaced, when it was regenerated. */
  replacedDesignOf: string | null
  /** The kept design, read-only (D11). */
  design: { markup: string; styles: string[]; slots: QuizPresentation["slots"] } | null
}

export interface QuizDesignsResponse {
  /** Only imported books have a design to keep. */
  available: boolean
  quizzes: QuizDesignItem[]
}

export class QuizDesignError extends Error {}

type Bundle = ReturnType<typeof readAdtBundle>

function currentQuizzes(storage: Storage): Array<{ quizId: string; afterPageId: string }> {
  const row = storage.getLatestNodeData("quiz-generation", "book")
  if (!row?.data) return []
  const data = withResolvedQuizIds(row.data as QuizGenerationOutput)
  return data.quizzes.map((quiz, index) => ({ quizId: resolveQuizId(quiz, index), afterPageId: quiz.afterPageId }))
}

/** Read the design of the archive page for `sourceQuizId`. */
export function captureFromBundle(
  bundle: Bundle,
  revisionId: string,
  sourceQuizId: string,
  afterPageId: string,
): ReturnType<typeof captureQuizPresentation> | null {
  const page = bundle.pages.find((candidate) => candidate.section_id === sourceQuizId)
  if (!page) return null
  const html = bundle.pageHtml[page.href] ?? ""
  const captured = captureQuizPresentation(html, sourceQuizId, {
    source: {
      revisionId,
      href: page.href,
      sha256: createHash("sha256").update(html).digest("hex"),
      quizId: sourceQuizId,
    },
    anchor: { afterPageId },
  })
  // An unedited Studio export has nothing to keep: keeping it would freeze an
  // old Studio theme instead of following Studio's current one.
  if (captured.ok && !captured.requested && !quizPresentationDiffersFromStudio(captured.presentation, sourceQuizId)) {
    return { ok: false, reason: "nothing-to-keep", requested: false }
  }
  return captured
}

function readSource(label: string, booksDir: string): { bundle: Bundle; revisionId: string } | null {
  const bookDir = bookDirFor(label, booksDir)
  if (!isImportedAdtProject(bookDir)) return null
  try {
    const { revisionId } = readImportedAdtCurrent(bookDir)
    return { bundle: readAdtBundle(readImportedAdtSourceArchive(bookDir)), revisionId }
  } catch (error) {
    if (error instanceof ImportedAdtSourceError) return null
    throw error
  }
}

/**
 * At import: keep the design of every quiz whose page asks for it
 * (`data-adt-presentation="keep"`, D9). The attribute records an opt-in
 * already made, in Studio before an earlier export or by the ADT Agent.
 */
export function keepRequestedQuizDesigns(label: string, booksDir: string, bundle: Bundle, revisionId: string): string[] {
  const storage = createBookStorage(parseBookLabel(label), booksDir)
  try {
    const kept: string[] = []
    for (const quiz of currentQuizzes(storage)) {
      const captured = captureFromBundle(bundle, revisionId, quiz.quizId, quiz.afterPageId)
      if (!captured?.ok || !captured.requested) continue
      if (storage.getLatestNodeData(QUIZ_PRESENTATION_NODE, quiz.quizId)) continue
      storage.putNodeData(QUIZ_PRESENTATION_NODE, quiz.quizId, captured.presentation)
      kept.push(quiz.quizId)
    }
    return kept
  } finally {
    storage.close()
  }
}

function stateOf(storage: Storage, quizId: string): { state: QuizDesignState; design: QuizPresentation | null } {
  const row = storage.getLatestNodeData(QUIZ_PRESENTATION_NODE, quizId)
  if (!row?.data) return { state: "none", design: null }
  const parsed = QuizPresentation.safeParse(row.data)
  if (!parsed.success) return { state: "none", design: null }
  if (parsed.data.mode === "studio") return { state: "studio", design: parsed.data }
  return resolveQuizPresentation(parsed.data).presentation
    ? { state: "kept", design: parsed.data }
    : { state: "none", design: null }
}

/** Every quiz of an imported book, with its design state (D1, D11). */
export function listQuizDesigns(label: string, booksDir: string): QuizDesignsResponse {
  const source = readSource(label, booksDir)
  if (!source) return { available: false, quizzes: [] }
  const storage = createBookStorage(parseBookLabel(label), booksDir)
  try {
    const quizzes = currentQuizzes(storage)
    const current = new Set(quizzes.map((quiz) => quiz.quizId))
    // Kept designs whose quiz is gone, by where the quiz sat.
    const orphaned = new Map<string, string>()
    for (const designId of storage.getNodeItemIds(QUIZ_PRESENTATION_NODE)) {
      if (current.has(designId)) continue
      const { state, design } = stateOf(storage, designId)
      if (state === "kept" && design) orphaned.set(design.anchor.afterPageId, designId)
    }
    return {
      available: true,
      quizzes: quizzes.map((quiz) => {
        const { state, design } = stateOf(storage, quiz.quizId)
        const captured = captureFromBundle(source.bundle, source.revisionId, quiz.quizId, quiz.afterPageId)
        const replacedDesignOf = state === "none" ? orphaned.get(quiz.afterPageId) ?? null : null
        return {
          quizId: quiz.quizId,
          afterPageId: quiz.afterPageId,
          state,
          keepable: Boolean(captured?.ok),
          reason: captured && !captured.ok ? captured.reason : captured ? null : "no-quiz-section",
          replacedDesignOf,
          design: state === "kept" && design
            ? { markup: design.markup, styles: design.styles, slots: design.slots }
            : null,
        }
      }),
    }
  } finally {
    storage.close()
  }
}

/** Turn the imported design on (from the source archive) or off for the given
 * quizzes, or for every quiz when none are named. Each change is a new version. */
export function setQuizDesigns(label: string, booksDir: string, keep: boolean, quizIds?: string[]): QuizDesignsResponse {
  const source = readSource(label, booksDir)
  if (!source) throw new QuizDesignError("Only an imported book has a quiz design to keep.")
  const storage = createBookStorage(parseBookLabel(label), booksDir)
  try {
    const quizzes = currentQuizzes(storage)
    const known = new Set(quizzes.map((quiz) => quiz.quizId))
    for (const id of quizIds ?? []) {
      if (!known.has(id)) throw new QuizDesignError(`No quiz ${id} in this book.`)
    }
    const targets = quizIds ? quizzes.filter((quiz) => quizIds.includes(quiz.quizId)) : quizzes
    for (const quiz of targets) {
      const { state, design } = stateOf(storage, quiz.quizId)
      if (keep) {
        if (state === "kept") continue
        // Turning a design back on restores the version that was turned off.
        if (state === "studio" && design && resolveQuizPresentation({ ...design, mode: "imported" }).presentation) {
          storage.putNodeData(QUIZ_PRESENTATION_NODE, quiz.quizId, { ...design, mode: "imported" })
          continue
        }
        const captured = captureFromBundle(source.bundle, source.revisionId, quiz.quizId, quiz.afterPageId)
        if (!captured?.ok) {
          if (quizIds) throw new QuizDesignError(`Quiz ${quiz.quizId}'s design can't be kept.`)
          continue
        }
        storage.putNodeData(QUIZ_PRESENTATION_NODE, quiz.quizId, captured.presentation)
      } else if (state === "kept" && design) {
        storage.putNodeData(QUIZ_PRESENTATION_NODE, quiz.quizId, { ...design, mode: "studio" })
      }
    }
  } finally {
    storage.close()
  }
  return listQuizDesigns(label, booksDir)
}

/** "Apply the imported design" to a quiz that replaced one with a kept design (D6). */
export function applyQuizDesignFrom(label: string, booksDir: string, quizId: string, fromQuizId: string): QuizDesignsResponse {
  const storage = createBookStorage(parseBookLabel(label), booksDir)
  try {
    const target = currentQuizzes(storage).find((quiz) => quiz.quizId === quizId)
    if (!target) throw new QuizDesignError(`No quiz ${quizId} in this book.`)
    const { state, design } = stateOf(storage, fromQuizId)
    if (state !== "kept" || !design) throw new QuizDesignError(`Quiz ${fromQuizId} has no kept design.`)
    storage.putNodeData(QUIZ_PRESENTATION_NODE, quizId, { ...design, anchor: { afterPageId: target.afterPageId } })
  } finally {
    storage.close()
  }
  return listQuizDesigns(label, booksDir)
}
