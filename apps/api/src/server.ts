import { serve } from "@hono/node-server"
import { configureOutboundConnections } from "@adt/llm"
import { cleanupInterruptedSteps, initializePromptModelRegistrations } from "@adt/storage"
import { upgradeImportedAdtProjects } from "./services/adt-import/projection.js"
import { promptModelsSource } from "./routes/prompts.js"
import app, { booksDir, promptsDir } from "./app.js"

declare global {
  namespace NodeJS {
    interface Process {
      parentPort?: {
        postMessage: (message: unknown) => void
      }
    }
  }
}

const LOOPBACK_ONLY_HOST = "127.0.0.1"

type ServerInfo = { port: number }
type ServeFn = (
  options: { fetch: typeof app.fetch; port: number; hostname?: string },
  onListen?: (info: ServerInfo) => void
) => unknown

interface StartServerOptions {
  serveFn?: ServeFn
  cleanupFn?: (dir: string) => void
  upgradeFn?: (dir: string) => void
  /** Settings set-up for the custom prompt models. Its failure is logged, and
   * Settings → Prompts offers a retry; it never keeps the server from starting. */
  initializePromptModelsFn?: (dir: string) => void
  booksDirPath?: string
  fetchHandler?: typeof app.fetch
  port?: number
  log?: (message: string) => void
}

export function startServer(options: StartServerOptions = {}): unknown {
  const isDesktop = process.env?.ADT_ENVIRONMENT === "electron"
  const defaultPort = isDesktop ? "0" : "3001"
  const port = options.port ?? parseInt(process.env.PORT ?? defaultPort, 10)
  const serveFn = options.serveFn ?? (serve as ServeFn)
  const cleanupFn = options.cleanupFn ?? cleanupInterruptedSteps
  const upgradeFn = options.upgradeFn ?? upgradeImportedAdtProjects
  const initializePromptModelsFn = options.initializePromptModelsFn
    ?? ((dir: string) => { initializePromptModelRegistrations(promptModelsSource(promptsDir, dir)) })
  const booksDirPath = options.booksDirPath ?? booksDir
  const fetchHandler = options.fetchHandler ?? app.fetch
  const log = options.log ?? console.log

  // Before anything can call a provider: connections opened later inherit it.
  configureOutboundConnections()

  // Startup-only cleanup: run once before the server accepts requests.
  cleanupFn(booksDirPath)
  // Re-project imported-ADT books whose projection predates this build. Reads
  // each book's immutable source archive, so it is safe to repeat.
  upgradeFn(booksDirPath)
  try { initializePromptModelsFn(booksDirPath) }
  catch (error) { console.error("[settings] custom prompt models were not set up; retry in Settings → Prompts", error) }

  console.log({
    ADT_ENVIRONMENT: process.env.ADT_ENVIRONMENT
  })

  return serveFn(
    {
      fetch: fetchHandler,
      port,
      ...(isDesktop ? { hostname: LOOPBACK_ONLY_HOST } : {}),
    },
    (info) => {
      log(`API server running on http://localhost:${info.port}`)
      process.parentPort?.postMessage({ type: "api-ready", port: info.port })
    },
  )
}
