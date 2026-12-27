import { z } from "zod"
import { CommenterDisplayName } from "./commenter-name.js"

export const PUBLISH_WORKER_VERSION = "0.15.0"

/**
 * The oldest control plane this Studio's book host works against.
 *
 * A book host is deployed fresh on every share, but it reads the control plane's database and
 * joins its realtime room, and those only change when the author installs an update. Raise this
 * whenever a book host starts to rely on a table, a column or a room message the control plane
 * did not always have — publishing then asks for the update instead of deploying a host that
 * would half-work against the old one.
 */
export const BOOK_HOST_MIN_CONTROL_PLANE_VERSION = "0.15.0"

/** Numeric dotted-version comparison: `true` when `version` is `minimum` or newer. Anything
 *  that does not parse is treated as unknown and allowed, so a missing version never blocks. */
export function isVersionAtLeast(version: string | null | undefined, minimum: string): boolean {
  if (!version) return true
  const parse = (value: string) => value.split(".").map((part) => Number.parseInt(part, 10))
  const have = parse(version)
  const need = parse(minimum)
  if (have.some(Number.isNaN) || need.some(Number.isNaN)) return true
  for (let index = 0; index < Math.max(have.length, need.length); index += 1) {
    const a = have[index] ?? 0
    const b = need[index] ?? 0
    if (a !== b) return a > b
  }
  return true
}

/** Limits apply to the expanded file tree declared when an upload starts. */
export const PUBLICATION_SNAPSHOT_MAX_FILES = 20_000
/** Workers Static Assets accepts files up to 25 MiB on every plan. */
export const PUBLICATION_SNAPSHOT_MAX_FILE_BYTES = 25 * 1024 * 1024
export const PUBLICATION_SNAPSHOT_MAX_BYTES = 512 * 1024 * 1024

export const PUBLICATION_TOKEN_LENGTH = 32

export const PUBLICATION_ACCESS_COOKIE = "adt_pub_access"

/** 90 days, matching the commenter session cookie: one code entry per device per season. */
export const PUBLICATION_ACCESS_MAX_AGE_SECONDS = 90 * 24 * 60 * 60

export const PUBLICATION_ACCESS_CODE_MIN_LENGTH = 4

export const PUBLICATION_ACCESS_CODE_MAX_LENGTH = 12

export const PUBLICATION_ACCESS_CODE_LENGTH = 6

/** No `O`/`I`/`0`/`1`: the code is read off a screen and typed on a phone, often by a child,
 *  so every character has to survive being spoken aloud and copied by hand. */
export const PUBLICATION_ACCESS_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

/** Case is normalized away on both sides (set and verify), so the code a reviewer types is
 *  never wrong for having been shouted across a classroom in lower case. */
export const PublicationAccessCode = z
  .string()
  .trim()
  .min(PUBLICATION_ACCESS_CODE_MIN_LENGTH)
  .max(PUBLICATION_ACCESS_CODE_MAX_LENGTH)
  .regex(/^\S+$/)
export type PublicationAccessCode = z.infer<typeof PublicationAccessCode>

export const PublicationToken = z.string().regex(/^[A-Za-z0-9_-]{22,64}$/)
export type PublicationToken = z.infer<typeof PublicationToken>

export const PublicationState = z.enum(["active", "expired", "revoked"])
export type PublicationState = z.infer<typeof PublicationState>

export const PublicationPageEntry = z.object({
  section_id: z.string().min(1),
  href: z.string().min(1),
  page_number: z.number().int().min(1).optional(),
})
export type PublicationPageEntry = z.infer<typeof PublicationPageEntry>

export const PublicationVersion = z.object({
  version: z.number().int().min(1),
  page_manifest: z.array(PublicationPageEntry),
  created_at: z.string().datetime(),
})
export type PublicationVersion = z.infer<typeof PublicationVersion>

export const Publication = z.object({
  token: PublicationToken,
  title: z.string().min(1),
  book_label: z.string().min(1),
  current_version: z.number().int().min(1),
  created_at: z.string().datetime(),
  expires_at: z.string().datetime().nullable(),
  revoked_at: z.string().datetime().nullable(),
  comments: z.boolean().optional(),
})
export type Publication = z.infer<typeof Publication>

export const PublicationUploadFile = z.object({
  path: z.string().min(1),
  bytes: z.number().int().min(0).max(PUBLICATION_SNAPSHOT_MAX_FILE_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  /** Workers Static Assets uses a different, 32-character content address. Optional while
   * old R2-backed workers remain readable during the storage migration. */
  asset_hash: z.string().regex(/^[0-9a-f]{32}$/).optional(),
})
export type PublicationUploadFile = z.infer<typeof PublicationUploadFile>

const PublicationUploadFiles = z
  .array(PublicationUploadFile)
  .min(1)
  .max(PUBLICATION_SNAPSHOT_MAX_FILES)
  .superRefine((files, ctx) => {
    const seen = new Set<string>()
    let total = 0
    for (const [index, file] of files.entries()) {
      if (seen.has(file.path)) {
        ctx.addIssue({ code: "custom", path: [index, "path"], message: "Duplicate file path" })
      }
      seen.add(file.path)
      total += file.bytes
    }
    if (total < 1 || total > PUBLICATION_SNAPSHOT_MAX_BYTES) {
      ctx.addIssue({
        code: "custom",
        message: `Snapshot size must be between 1 and ${PUBLICATION_SNAPSHOT_MAX_BYTES} bytes`,
      })
    }
  })

const PublicationUploadBase = {
  token: PublicationToken,
  page_manifest: z.array(PublicationPageEntry),
  files: PublicationUploadFiles,
}

export const PublicationUploadStartRequest = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("create"),
    ...PublicationUploadBase,
    title: z.string().min(1),
    book_label: z.string().min(1),
    expires_at: z.string().datetime().nullable().optional(),
    /** Plaintext in HTTPS; the Worker stores only its PBKDF2 hash. */
    access_code: PublicationAccessCode.nullable().optional(),
    comments: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("version"), ...PublicationUploadBase }),
])
export type PublicationUploadStartRequest = z.infer<typeof PublicationUploadStartRequest>

export const PublicationUploadStatus = z.enum(["open", "committed", "aborted"])
export type PublicationUploadStatus = z.infer<typeof PublicationUploadStatus>

export const PublicationUploadStartResponse = z.object({
  upload_id: z.string().min(1),
  token: PublicationToken,
  version: z.number().int().min(1),
})
export type PublicationUploadStartResponse = z.infer<typeof PublicationUploadStartResponse>

export const PublicationUploadFileResponse = z.object({
  path: z.string().min(1),
  bytes: z.number().int().min(0),
})
export type PublicationUploadFileResponse = z.infer<typeof PublicationUploadFileResponse>

export const PublicationCreateResponse = z.object({
  publication: Publication,
  version: PublicationVersion,
  url: z.string().url(),
  has_access_code: z.boolean().default(false),
})
export type PublicationCreateResponse = z.infer<typeof PublicationCreateResponse>

export const PublicationVersionCreateResponse = z.object({
  publication: Publication,
  version: PublicationVersion,
})
export type PublicationVersionCreateResponse = z.infer<typeof PublicationVersionCreateResponse>

export const PublicationUploadCommitResponse = PublicationCreateResponse.extend({
  upload_id: z.string().min(1),
})
export type PublicationUploadCommitResponse = z.infer<typeof PublicationUploadCommitResponse>

export const PublicationUploadAbortResponse = z.object({
  upload_id: z.string().min(1),
  state: z.literal("aborted"),
  objects_deleted: z.number().int().min(0),
})
export type PublicationUploadAbortResponse = z.infer<typeof PublicationUploadAbortResponse>

export const PublicationExpiryUpdateRequest = z.object({
  expires_at: z.string().datetime().nullable(),
})
export type PublicationExpiryUpdateRequest = z.infer<typeof PublicationExpiryUpdateRequest>

/** Both fields are optional and independent: an absent key is "leave this alone", so setting a
 *  code can never silently clear an end date. `access_code: null` removes the code. */
export const PublicationUpdateRequest = z
  .object({
    expires_at: z.string().datetime().nullable().optional(),
    access_code: PublicationAccessCode.nullable().optional(),
    comments: z.boolean().optional(),
  })
  .refine(
    (value) => value.expires_at !== undefined || value.access_code !== undefined || value.comments !== undefined,
    { message: "Provide expires_at, access_code or comments" },
  )
export type PublicationUpdateRequest = z.infer<typeof PublicationUpdateRequest>

/** The code a reviewer types, and the name they type beside it. Deliberately lenient — a wrong
 *  code is `401`, never a `400`, so the route cannot be used to probe the code's length. `name`
 *  is optional for API compatibility: without it the door only grants admission, and the
 *  reader's composer asks for a name at the first comment instead. */
export const PublicationAccessRequest = z.object({
  code: z.string().max(256),
  name: CommenterDisplayName.optional(),
})
export type PublicationAccessRequest = z.infer<typeof PublicationAccessRequest>

/** `has_access_code` is `default(false)` rather than required so a Studio running ahead of a
 *  0.4.x worker still parses its answers. Never the code or its hash. */
export const PublicationResponse = z.object({
  publication: Publication,
  has_access_code: z.boolean().default(false),
})
export type PublicationResponse = z.infer<typeof PublicationResponse>

export const PublicationDetail = z.object({
  publication: Publication,
  versions: z.array(PublicationVersion),
  url: z.string().url(),
  has_access_code: z.boolean().default(false),
})
export type PublicationDetail = z.infer<typeof PublicationDetail>

/** One row of the account-wide list (§4.18). `snapshot_bytes` is the bytes this publication
 *  actually occupies in R2 — the sum over every version's unpacked files, measured by the
 *  worker as it wrote them — and is `null` for versions published before migration 0004.
 *  `comment_count` is every surviving message, replies included; `unresolved_count` counts
 *  open *threads* (undeleted roots with no `resolved_at`), which is exactly what the Feedback
 *  stage's badge counts, so the two screens can never disagree. */
export const PublicationListEntry = z.object({
  publication: Publication,
  url: z.string().url(),
  has_access_code: z.boolean().default(false),
  version_count: z.number().int().min(0),
  comment_count: z.number().int().min(0),
  unresolved_count: z.number().int().min(0),
  snapshot_bytes: z.number().int().min(0).nullable(),
  /** When the newest version was uploaded — "last updated" on the dashboard. `null` only for a
   *  publication whose `versions` rows are somehow gone. */
  last_published_at: z.string().datetime().nullable(),
})
export type PublicationListEntry = z.infer<typeof PublicationListEntry>

export const PublicationList = z.object({
  publications: z.array(PublicationListEntry),
})
export type PublicationList = z.infer<typeof PublicationList>

/**
 * One reader of a publication.
 *
 * A row exists for every person the worker minted a session for — which happens at exactly two
 * doors: the access-code gate, which asks for a name on the way in, and the comment composer,
 * which asks before the first comment. It is therefore **not** a visit log: somebody who opens
 * an un-coded link, reads and leaves is not here, because nothing about them was ever recorded.
 * Every screen showing this list has to phrase it as "readers who joined", never as "everyone
 * who opened the link".
 */
export const PublicationReader = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  joined_at: z.string().datetime(),
  comment_count: z.number().int().min(0),
  /** `null` for a reader who gave a name and never wrote anything. */
  last_comment_at: z.string().datetime().nullable(),
})
export type PublicationReader = z.infer<typeof PublicationReader>

export const PublicationReaderList = z.object({
  readers: z.array(PublicationReader),
})
export type PublicationReaderList = z.infer<typeof PublicationReaderList>

export const PublicationDeleteResult = z.object({
  token: PublicationToken,
  /** `false` when the token was already unknown to the account. The call still succeeded —
   *  the caller asked for it to be gone, and it is — so this is information, not an error. */
  deleted: z.boolean(),
  objects_deleted: z.number().int().min(0),
})
export type PublicationDeleteResult = z.infer<typeof PublicationDeleteResult>

export const PublishWorkerHealth = z.object({
  ok: z.literal(true),
  version: z.string().min(1),
})
export type PublishWorkerHealth = z.infer<typeof PublishWorkerHealth>

export const PublishErrorCode = z.enum([
  "invalid_request",
  "unauthorized",
  "not_found",
  "name_taken",
  "invalid_claim",
  "expired",
  "revoked",
  "comments_off",
  "payload_too_large",
  "rate_limited",
  "not_implemented",
  "internal_error",
])
export type PublishErrorCode = z.infer<typeof PublishErrorCode>

export const PublishErrorResponse = z.object({
  error: PublishErrorCode,
  message: z.string().optional(),
})
export type PublishErrorResponse = z.infer<typeof PublishErrorResponse>

export const PublishStepId = z.enum(["export", "package", "upload", "register"])
export type PublishStepId = z.infer<typeof PublishStepId>

export const PublishStepDescriptor = z.object({
  id: PublishStepId,
  number: z.number().int().min(1).max(4),
  label: z.string().min(1),
})
export type PublishStepDescriptor = z.infer<typeof PublishStepDescriptor>

export const PUBLISH_STEPS: readonly PublishStepDescriptor[] = [
  { id: "export", number: 1, label: "Build the web version" },
  { id: "package", number: 2, label: "Package the files" },
  { id: "upload", number: 3, label: "Upload to your Cloudflare" },
  { id: "register", number: 4, label: "Create the share link" },
]

export const PUBLISH_STEP_COUNT = PUBLISH_STEPS.length

/** `pending` is a client-side display state for steps the stream has not reached yet —
 *  the SSE stream itself only ever emits the other three. Mirrors `ProvisionStepStatus`. */
export const PublishStepStatus = z.enum(["pending", "running", "done", "error"])
export type PublishStepStatus = z.infer<typeof PublishStepStatus>

export const PublishErrorCodeStudio = z.enum([
  "publish_not_connected",
  "reconnect_required",
  "published_already",
  "not_published",
  "export_failed",
  "package_failed",
  "upload_failed",
  "worker_unreachable",
  /** The worker answered, but it is older than the Studio and has never heard of the route that
   *  was asked for. Distinct from `worker_unreachable` (nothing answered) and from
   *  `not_published` (it answered *our* 404), because the only cure is installing the update. */
  "worker_outdated",
  "snapshot_too_large",
  /** The Cloudflare account is already hosting as many books as its plan allows. Each live
   *  book has its own Worker, so the ceiling is the account's Worker limit. Permanent until
   *  the author deletes a book, which is why it must not read like a retryable upload. */
  "account_book_limit",
  /** The account has never picked a workers.dev subdomain, so a published book would have no
   *  web address. A one-time action in the Cloudflare dashboard. */
  "no_workers_subdomain",
  "not_revoked",
  /** A publish or "Update site" is already running for this book. The read-patch-restore of
   *  `assets/config.json` and the worker's own version numbering are not safe to interleave, so
   *  a second request while one is in flight is refused rather than queued or raced. No
   *  dedicated Studio copy exists for it — it falls back to the generic error text. */
  "publish_in_progress",
])
export type PublishErrorCodeStudio = z.infer<typeof PublishErrorCodeStudio>

/** What the wire can carry — `pending` exists only in the client's own step table. */
export const PublishStepEventStatus = PublishStepStatus.exclude(["pending"])
export type PublishStepEventStatus = z.infer<typeof PublishStepEventStatus>

export const PublishStepEvent = z.object({
  type: z.literal("step"),
  id: PublishStepId,
  number: z.number().int().min(1),
  label: z.string().min(1),
  status: PublishStepEventStatus,
  message: z.string().optional(),
  error: z.string().optional(),
  /**
   * How far through its own work the step is, when it knows.
   *
   * Separate from `message` because a sentence is not a quantity: the client has to be able to
   * draw a bar, announce "184 of 340" in the reader's own language, and — for the upload — say
   * which of the book's pages have landed. A formatted string can do none of those, and the
   * one that was here before was English baked into an API response.
   *
   * Absent on steps that genuinely cannot say. A missing `total` means indeterminate, which is
   * an honest answer; a `total` that arrives late is not, so a step that will report progress
   * sends `done: 0` with its `total` as its first running event.
   */
  done: z.number().int().min(0).optional(),
  total: z.number().int().min(0).optional(),
  /** What is being counted, so the client can put it into words. */
  unit: z.enum(["files", "pages", "bytes"]).optional(),
})
export type PublishStepEvent = z.infer<typeof PublishStepEvent>

export const PublishCompleteEvent = z.object({
  type: z.literal("complete"),
  publication: Publication,
  version: PublicationVersion,
  url: z.string().url(),
})
export type PublishCompleteEvent = z.infer<typeof PublishCompleteEvent>

export const PublishErrorEvent = z.object({
  type: z.literal("error"),
  code: PublishErrorCodeStudio,
  message: z.string(),
  step_id: PublishStepId.nullable(),
})
export type PublishErrorEvent = z.infer<typeof PublishErrorEvent>

/**
 * What a book's share run is doing, as the server last saw it.
 *
 * The run is driven over SSE, but the stream is the browser's, and the run outlives it — a page
 * that reloads or moves to another stage mid-run keeps nothing. This is what it reads to pick
 * the run back up, and how it learns a run ended while nobody was watching.
 */
export const PublishRunSnapshot = z.object({
  kind: z.enum(["publish", "update"]),
  /** `cancelled` is the author's Stop, honoured before the link was made. */
  status: z.enum(["running", "done", "error", "cancelled"]),
  step_states: z.array(PublishStepStatus),
  active_step: z.number().int().min(1).nullable(),
  progress: z
    .object({ done: z.number().int().min(0), total: z.number().int().min(0), unit: z.enum(["files", "pages", "bytes"]) })
    .nullable(),
  failure: z
    .object({ code: z.union([PublishErrorCodeStudio, z.literal("unknown")]), message: z.string(), step_id: PublishStepId.nullable() })
    .nullable(),
  result: z.object({ url: z.string().url(), publication: Publication }).nullable(),
  started_at: z.string().datetime(),
  finished_at: z.string().datetime().nullable(),
})
export type PublishRunSnapshot = z.infer<typeof PublishRunSnapshot>

export const PublishProgressEvent = z.discriminatedUnion("type", [
  PublishStepEvent,
  PublishCompleteEvent,
  PublishErrorEvent,
])
export type PublishProgressEvent = z.infer<typeof PublishProgressEvent>

export const BookPublicationVersionRecord = z.object({
  version: z.number().int().min(1),
  published_at: z.string().datetime(),
  page_count: z.number().int().min(0),
  /**
   * The book's content revision at the moment this version was published — the highest
   * `node_data` version across every node except the publication record itself.
   *
   * It exists to answer one question the author has every time they open Publishing: *is what my
   * reviewers see still current?* Comparing file timestamps cannot answer it, because publishing
   * writes the publication record into the same database and so always looks like a fresh edit.
   * Comparing revisions can: the number only moves when a pipeline step or a manual edit writes
   * a new node version.
   *
   * `null` for versions published before this was recorded — which must read as "unknown", never
   * as "no changes".
   */
  content_revision: z.number().int().min(0).nullable().default(null),
})
export type BookPublicationVersionRecord = z.infer<typeof BookPublicationVersionRecord>

/** The book-local half of a publication: enough to rebuild the share link, list the
 *  version history and recover from a partial upload without reaching the worker. */
/**
 * What to leave out of a published snapshot.
 *
 * Every flag defaults to *included*, so an absent object publishes the whole book and no
 * existing caller changes behaviour. Only the reasons to leave something out are worth naming:
 * read-aloud audio is usually the bulk of a big book — a novel with two narrated locales can be
 * 72 MB of the 131 MB it packages to — and it is the one part a reviewer looking at layout and
 * wording does not need. The 100 MB transport cap is what forces the choice.
 *
 * Mirrors `ExportFeatures` in the export service, which the packaging step already honours; the
 * publish path was simply never handed one.
 */
export const PublishFeatureSelection = z.object({
  glossary: z.boolean().optional(),
  readAloud: z.boolean().optional(),
  quizzes: z.boolean().optional(),
  signLanguage: z.boolean().optional(),
  comments: z.boolean().optional(),
  /** Locales to include. Absent means every locale the book has. */
  languages: z.array(z.string().min(1)).optional(),
})
export type PublishFeatureSelection = z.infer<typeof PublishFeatureSelection>

export const BookPublicationRecord = z.object({
  token: PublicationToken,
  base_url: z.string().url(),
  worker_url: z.string().min(1),
  created_at: z.string().datetime(),
  expires_at: z.string().datetime().nullable(),
  revoked_at: z.string().datetime().nullable(),
  versions: z.array(BookPublicationVersionRecord),
  /** The access code **in plaintext**, on the author's own machine only. The worker keeps a
   *  PBKDF2 hash and can never answer "what was the code" — but the author has to be able to
   *  read it back to share it, so this is the one place it is legible. Never leaves the API's
   *  own host: it reaches the browser through the Studio's own localhost origin, exactly like
   *  the book's contents. `default(null)` so pre-M3.5 records still parse. */
  access_code: z.string().nullable().default(null),
  has_access_code: z.boolean().default(false),
  /** Set when the author deleted the publication for good. The row is not removed, because
   *  book data is versioned rather than overwritten — so this is the tombstone that says the
   *  book has no publication any more. `readPublicationRecord` turns it back into `null`,
   *  which is what every caller already handles. */
  deleted_at: z.string().datetime().nullable().default(null),
  /** What the author chose to leave out when this link was first made.
   *
   *  Remembered because "Update site" must repeat it: a book published without its narration
   *  fits under the transport cap precisely *because* of that choice, so an update that
   *  silently put the audio back would fail at the same wall the choice existed to avoid — and
   *  it would fail on the step after the author had already waited through an export. `null`
   *  for links made before this was recorded, and for the ordinary case of publishing
   *  everything. */
  features: PublishFeatureSelection.nullable().default(null),
  /** The book host version deployed for this link on its last share or update. The host is
   *  redeployed on every one, so this is how the Studio knows which books still run an older
   *  reader and would pick up the new one with "Update site". `null` for links made before
   *  this was recorded — which, by construction, are older than every host that records it. */
  host_version: z.string().nullable().default(null),
})
export type BookPublicationRecord = z.infer<typeof BookPublicationRecord>

/**
 * A commit the Studio sent and may never have heard back from.
 *
 * Written just before the commit and settled once its outcome is known. A connection lost on
 * the way back — or the Studio quitting — used to leave a version live on Cloudflare that this
 * computer had no record of: a first share's link the author never got, or an update missing
 * from the book's history. The next status read asks the control plane how the upload ended
 * and, if it was committed, files the record this run would have filed. It never commits on
 * the author's behalf.
 */
export const PendingPublicationCommit = z.object({
  upload_id: z.string().min(1),
  token: PublicationToken,
  base_url: z.string().url(),
  worker_url: z.string().min(1),
  page_count: z.number().int().min(0),
  content_revision: z.number().int().min(0).nullable(),
  access_code: z.string().nullable(),
  features: PublishFeatureSelection.nullable(),
  host_version: z.string().nullable(),
  /** The record before this run, for an update; `null` for a first share. */
  previous: BookPublicationRecord.nullable(),
  started_at: z.string().datetime(),
  /** Set once the outcome is known. The note is versioned with the book, never deleted. */
  settled_at: z.string().datetime().nullable().default(null),
})
export type PendingPublicationCommit = z.infer<typeof PendingPublicationCommit>

export const BookPublicationStatus = z.object({
  connected: z.boolean(),
  record: BookPublicationRecord.nullable(),
  publication: Publication.nullable(),
  url: z.string().url().nullable(),
  worker_reachable: z.boolean(),
  /** The worker answered but refused this computer's management secret — another Studio
   *  connected to the same account has replaced it. A different problem from "not answering",
   *  with a different fix: reconnect here. */
  worker_rejected: z.boolean().default(false),
  /** The worker's answer when it is reachable, the local record's otherwise. */
  has_access_code: z.boolean().default(false),
  /** The book's content revision *now*, to compare against the live version's. `null` when the
   *  book is gone from this machine, which is the one case where nothing can be said. */
  content_revision: z.number().int().min(0).nullable().default(null),
})
export type BookPublicationStatus = z.infer<typeof BookPublicationStatus>

/** One dashboard row: the account's publication joined to what the Studio knows locally.
 *  `book_exists` is the load-bearing merge result — a publication whose book directory is gone
 *  is still live on the internet, and the screen has to say so instead of hiding it. */
export const PublicationSummary = z.object({
  token: PublicationToken,
  /** The local book's title when it still exists, the worker's stored title otherwise. */
  title: z.string().min(1),
  book_label: z.string().min(1),
  book_exists: z.boolean(),
  url: z.string().url().nullable(),
  current_version: z.number().int().min(1),
  version_count: z.number().int().min(0),
  created_at: z.string().datetime(),
  last_published_at: z.string().datetime().nullable(),
  expires_at: z.string().datetime().nullable(),
  revoked_at: z.string().datetime().nullable(),
  has_access_code: z.boolean(),
  /** The code **in plaintext**, read back from the book's own record on this machine — the same
   *  one the Publish panel shows. `null` when the publication has no code, or when the book has
   *  left this computer: the worker keeps only a PBKDF2 hash and can never answer "what was the
   *  code", so a lost book means a lost code. Never leaves the Studio's own localhost origin. */
  access_code: z.string().nullable().default(null),
  comment_count: z.number().int().min(0),
  unresolved_count: z.number().int().min(0),
  snapshot_bytes: z.number().int().min(0).nullable(),
  /** `local` rows come from the book's own `node_data` record because the worker could not be
   *  reached: their counts are unknown (`0` / `null`), not measured. */
  source: z.enum(["worker", "local"]),
  /** The book host version this link runs, as recorded on this computer at its last share or
   *  update. `null` when nobody recorded one — the link predates recording, or it was shared
   *  from another computer. */
  host_version: z.string().nullable().default(null),
  /** `true` when an "Update site" would move this link onto a newer book host: the book is on
   *  this computer, the link is live, and it runs something older than this Studio ships. */
  host_update_available: z.boolean().default(false),
})
export type PublicationSummary = z.infer<typeof PublicationSummary>

export const PublicationsTotals = z.object({
  published_count: z.number().int().min(0),
  active_count: z.number().int().min(0),
  /** Sum of the per-publication R2 occupancy the worker measured. Not a Cloudflare analytics
   *  read — the Studio holds no scope for one. */
  total_snapshot_bytes: z.number().int().min(0),
  /** `false` when at least one listed publication has no measured size (published before
   *  migration 0004, or listed from the local record), so the UI can say "at least". */
  snapshot_bytes_complete: z.boolean(),
  total_unresolved: z.number().int().min(0),
})
export type PublicationsTotals = z.infer<typeof PublicationsTotals>

export const PublicationsOverview = z.object({
  worker_reachable: z.boolean(),
  /** See `BookPublicationStatus.worker_rejected`. */
  worker_rejected: z.boolean().default(false),
  publications: z.array(PublicationSummary),
  totals: PublicationsTotals,
})
export type PublicationsOverview = z.infer<typeof PublicationsOverview>


export const BookPublishRequest = z.object({
  expires_at: z.string().datetime().nullable().optional(),
  access_code: PublicationAccessCode.nullable().optional(),
  features: PublishFeatureSelection.optional(),
})
export type BookPublishRequest = z.infer<typeof BookPublishRequest>

export function publicationStateAt(
  publication: Pick<Publication, "expires_at" | "revoked_at">,
  now: Date = new Date(),
): PublicationState {
  if (publication.revoked_at !== null) return "revoked"
  if (publication.expires_at !== null && Date.parse(publication.expires_at) <= now.getTime()) {
    return "expired"
  }
  return "active"
}
