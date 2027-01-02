import { createReviewApplicationContext } from "@adt/pipeline"
import { createOutputRoutes } from "./routes/outputs.js"
import path from "node:path"
import { bookWriterMiddleware } from "./middleware/book-writer.js"
import fs from "node:fs"
import os from "node:os"
import { unzipSync } from "fflate"
import { Hono } from "hono"
import { cors } from "hono/cors"
import { logger } from "hono/logger"
import { errorHandler } from "./middleware/error-handler.js"
import { healthRoutes } from "./routes/health.js"
import { createBookRoutes } from "./routes/books.js"
import { createBookEventsRoutes } from "./routes/book-events.js"
import { createPageRoutes } from "./routes/pages.js"
import { createDebugRoutes } from "./routes/debug.js"
import { createGlossaryRoutes } from "./routes/glossary.js"
import { createQuizRoutes } from "./routes/quizzes.js"
import { createPackageRoutes } from "./routes/package.js"
import { createPromptRoutes } from "./routes/prompts.js"
import { createTextCatalogRoutes } from "./routes/text-catalog.js"
import { createElementAudioRoutes } from "./routes/element-audio.js"
import { createEasyReadRoutes } from "./routes/easy-read.js"
import { createBookSummaryRoutes } from "./routes/book-summary.js"
import { createLeftOutReviewRoutes } from "./routes/left-out-review.js"
import { createBookOutlineRoutes } from "./routes/book-outline.js"
import { createFontRoutes } from "./routes/fonts.js"
import { createTypographyRoutes } from "./routes/typography.js"
import { createTTSRoutes } from "./routes/tts.js"
import { createStageRoutes } from "./routes/stages.js"
import { createTaskRoutes } from "./routes/tasks.js"
import { createBookEventBus } from "./services/book-event-bus.js"
import { createStageService } from "./services/stage-service.js"
import { createPageErrorDecisions } from "./services/page-error-decisions.js"
import { createStageRunner } from "./services/stage-runner.js"
import { createTaskService } from "./services/task-service.js"
import { createPresetRoutes } from "./routes/presets.js"
import { createAdtPreviewRoutes } from "./routes/adt-preview.js"
import { createSpeechConfigRoutes } from "./routes/speech-config.js"
import { createReviewerValidationRoutes } from "./routes/reviewer-validation.js"
import { createTocRoutes } from "./routes/toc.js"
import { createSignLanguageVideoRoutes } from "./routes/sign-language-videos.js"
import { createEditableActivitiesRoutes } from "./routes/editable-activities.js"
import { createAgentRoutes } from "./routes/agents.js"
import { createTranslationEvaluationRoutes } from "./routes/translation-evaluations.js"
import { createProviderRoutes } from "./routes/providers.js"
import { createCloudflareRoutes } from "./routes/cloudflare.js"
import { createConnectionStore, resolvePublishStateDir } from "./services/cloudflare/connection-store.js"
import { createCloudflareOAuthService } from "./services/cloudflare/oauth.js"
import { createPublishRoutes } from "./routes/publications.js"
import { createSetupRecommendationRoutes } from "./routes/setup-recommendation.js"
import { createSetupChatRoutes } from "./routes/setup-chat.js"
import { removeAbandonedAdtImports } from "./services/adt-import/marker.js"

// Resolve paths relative to monorepo root (2 levels up from apps/api/)
const projectRoot = path.resolve(
  process.env.PROJECT_ROOT ?? path.join(process.cwd(), "../..")
)
const booksDir = path.resolve(process.env.BOOKS_DIR ?? path.join(projectRoot, "books"))
const promptsDir = path.resolve(process.env.PROMPTS_DIR ?? path.join(projectRoot, "prompts"))
const configPath = path.resolve(
  process.env.CONFIG_PATH ?? path.join(projectRoot, "config.yaml")
)
const configFolderPath = path.resolve(
  process.env.CONFIG_FOLDER_PATH ?? path.join(projectRoot, "config")
)

let webAssetsDir: string
const adtResourcesZip = process.env.ADT_RESOURCES_ZIP
if (adtResourcesZip && fs.existsSync(adtResourcesZip)) {
  const extractDir = path.join(os.tmpdir(), `adt-assets-${process.pid}`)
  fs.mkdirSync(extractDir, { recursive: true })
  const unzipped = unzipSync(new Uint8Array(fs.readFileSync(adtResourcesZip)))
  for (const [filePath, data] of Object.entries(unzipped)) {
    const dest = path.join(extractDir, filePath)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, data)
  }
  webAssetsDir = extractDir
  process.on("exit", () => {
    try { fs.rmSync(extractDir, { recursive: true, force: true }) } catch {}
  })
  process.on("SIGTERM", () => process.exit(0))
} else {
  webAssetsDir = path.resolve(
    process.env.WEB_ASSETS_DIR ?? path.join(projectRoot, "assets", "adt")
  )
}

const reviewApplicationContext = await createReviewApplicationContext({ webAssetsDir })

// An ADT import interrupted by a crash or shutdown leaves a hidden, half-made
// book folder; no import of this process can be running yet, so clear them.
removeAbandonedAdtImports(booksDir)

const eventBus = createBookEventBus()
const pageErrorDecisions = createPageErrorDecisions(eventBus)
const stageRunner = createStageRunner()
const stageService = createStageService(stageRunner, eventBus, pageErrorDecisions)
const taskService = createTaskService(eventBus, booksDir)

const app = new Hono()

app.use("*", logger())
const ALLOWED_ORIGINS = [
  "http://localhost:5173",
  "app://adt.studio",
]

app.use(
  "*",
  cors({
    origin: ALLOWED_ORIGINS,
  })
)
app.onError(errorHandler)
app.use("/api/books/:label", bookWriterMiddleware(booksDir))
app.use("/api/books/:label/*", bookWriterMiddleware(booksDir))

app.route("/api", healthRoutes)
app.route("/api", createProviderRoutes(configPath, booksDir))
// Mounted before /books/:label so GET /books/events is not captured as a label.
app.route("/api", createBookEventsRoutes(eventBus))
app.route("/api", createBookRoutes(booksDir, webAssetsDir, configPath, taskService, undefined, promptsDir, reviewApplicationContext))
app.route("/api", createPageRoutes(booksDir, promptsDir, webAssetsDir, configPath, taskService, reviewApplicationContext))
app.route("/api", createLeftOutReviewRoutes(booksDir, promptsDir, configPath))
app.route("/api", createGlossaryRoutes(booksDir, promptsDir, configPath))
app.route("/api", createTocRoutes(booksDir))
app.route("/api", createDebugRoutes(booksDir, promptsDir, configPath, { scope: "current-process", capability: reviewApplicationContext.reuse }))
app.route("/api", createQuizRoutes(booksDir, promptsDir, configPath))
app.route("/api", createPackageRoutes(booksDir, webAssetsDir, configPath, taskService, promptsDir))
app.route("/api", createPromptRoutes(promptsDir, booksDir, configPath))
app.route("/api", createTextCatalogRoutes(booksDir, promptsDir, configPath))
app.route("/api", createElementAudioRoutes(booksDir))
app.route("/api", createOutputRoutes(booksDir, promptsDir, configPath))
app.route("/api", createEasyReadRoutes(booksDir, promptsDir, configPath))
app.route("/api", createBookSummaryRoutes(booksDir, promptsDir, configPath, taskService))
app.route("/api", createBookOutlineRoutes(booksDir))
app.route("/api", createFontRoutes(booksDir, promptsDir, configPath, taskService))
app.route("/api", createTypographyRoutes(booksDir))
app.route("/api", createEditableActivitiesRoutes(booksDir, promptsDir, configPath))
app.route("/api", createTTSRoutes(booksDir, configPath, taskService, promptsDir))
app.route(
  "/api",
  createStageRoutes(stageService, eventBus, pageErrorDecisions, booksDir, promptsDir, webAssetsDir, configPath, reviewApplicationContext)
)
app.route("/api", createTaskRoutes(taskService))
app.route("/api", createSetupRecommendationRoutes(booksDir, promptsDir, configPath))
app.route("/api", createSetupChatRoutes(booksDir, promptsDir, configPath))
app.route("/api", createPresetRoutes(configPath, booksDir))
app.route("/api", createAdtPreviewRoutes(booksDir, webAssetsDir, configPath, promptsDir))
app.route("/api", createSpeechConfigRoutes(configPath))
app.route("/api", createReviewerValidationRoutes(booksDir, configFolderPath, configPath))
app.route("/api", createSignLanguageVideoRoutes(booksDir))
app.route("/api", createAgentRoutes(booksDir, promptsDir, configPath, taskService))
app.route("/api", createTranslationEvaluationRoutes(booksDir, configPath, taskService))
/** One Cloudflare login service for both route groups below, so a renewal is never raced by a
 *  second service on the same saved login. */
const cloudflareOAuth = createCloudflareOAuthService({
  store: createConnectionStore(resolvePublishStateDir(booksDir)),
})
app.route(
  "/api",
  createCloudflareRoutes({
    booksDir,
    projectRoot,
    oauth: cloudflareOAuth,
  }),
)
app.route(
  "/api",
  createPublishRoutes({
    booksDir,
    oauth: cloudflareOAuth,
    webAssetsDir,
    configPath,
    projectRoot,
    promptsDir,
  }),
)

export default app
export { booksDir }
