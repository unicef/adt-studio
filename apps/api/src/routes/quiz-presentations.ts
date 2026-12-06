import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"
import { z } from "zod"
import { parseBookLabel } from "@adt/types"

import {
  QuizDesignError,
  applyQuizDesignFrom,
  listQuizDesigns,
  setQuizDesigns,
} from "../services/adt-import/quiz-presentation.js"

/**
 * An imported book's kept quiz designs (SPEC-0030): read them, turn them on or
 * off, and apply a kept design to a quiz that was regenerated.
 */

const QuizIds = z.array(z.string().regex(/^qz[0-9]+$/)).max(10_000).optional()
const SetBody = z.object({ keep: z.boolean(), quizIds: QuizIds })
const ApplyBody = z.object({ quizId: z.string().regex(/^qz[0-9]+$/), fromQuizId: z.string().regex(/^qz[0-9]+$/) })

function safeLabel(label: string): string {
  try {
    return parseBookLabel(label)
  } catch {
    throw new HTTPException(400, { message: `Invalid book label: ${label}` })
  }
}

function withDesignErrors<T>(operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    if (error instanceof QuizDesignError) throw new HTTPException(400, { message: error.message })
    throw error
  }
}

export function createQuizPresentationRoutes(booksDir: string): Hono {
  const app = new Hono()

  app.get("/books/:label/quiz-presentations", (c) =>
    c.json(listQuizDesigns(safeLabel(c.req.param("label")), booksDir)))

  app.put("/books/:label/quiz-presentations", async (c) => {
    const label = safeLabel(c.req.param("label"))
    const parsed = SetBody.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) throw new HTTPException(400, { message: "Invalid quiz design request" })
    return c.json(withDesignErrors(() => setQuizDesigns(label, booksDir, parsed.data.keep, parsed.data.quizIds)))
  })

  app.post("/books/:label/quiz-presentations/apply", async (c) => {
    const label = safeLabel(c.req.param("label"))
    const parsed = ApplyBody.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) throw new HTTPException(400, { message: "Invalid quiz design request" })
    return c.json(withDesignErrors(() => applyQuizDesignFrom(label, booksDir, parsed.data.quizId, parsed.data.fromQuizId)))
  })

  return app
}
