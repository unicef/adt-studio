import { Hono, type Context } from "hono"
import { HTTPException } from "hono/http-exception"
import { ReaderSourceConflictError } from "@adt/pipeline"
import { parseBookLabel, ReaderSourcePath, ReaderSourceSaveRequest } from "@adt/types"
import { createReaderSourceService } from "../services/reader-source-service.js"

function queryPath(c: Context): string {
  const parsed = ReaderSourcePath.safeParse(c.req.query("path"))
  if (!parsed.success) throw new HTTPException(400, { message: parsed.error.message })
  return parsed.data
}

function label(c: Context): string {
  return parseBookLabel(c.req.param("label") ?? "")
}

export function createReaderSourceRoutes(booksDir: string, webAssetsDir: string): Hono {
  const app = new Hono()
  const service = createReaderSourceService(booksDir, webAssetsDir)

  app.get("/books/:label/reader-source/status", (c) => c.json(service.status(label(c))))
  app.get("/books/:label/reader-source/tree", (c) => c.json(service.tree(label(c))))
  app.get("/books/:label/reader-source/file", (c) => c.json(service.file(label(c), queryPath(c))))

  app.put("/books/:label/reader-source/file", async (c) => {
    const parsed = ReaderSourceSaveRequest.safeParse(await c.req.json().catch(() => undefined))
    if (!parsed.success) throw new HTTPException(400, { message: parsed.error.message })
    const { path, content, baseVersion } = parsed.data
    try {
      return c.json({ version: await service.save(label(c), path, content, baseVersion) })
    } catch (error) {
      if (error instanceof ReaderSourceConflictError) throw new HTTPException(409, { message: error.message })
      throw error
    }
  })

  app.post("/books/:label/reader-source/follow-global", (c) => c.json({ version: service.followGlobal(label(c)) }))
  app.post("/books/:label/reader-source/compile", async (c) => c.json(await service.compile(label(c))))

  return app
}
