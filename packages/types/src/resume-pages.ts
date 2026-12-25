import { z } from "zod"
import { SkipPagesBody } from "./page-error.js"
import { StageName } from "./pipeline.js"
import { StoryboardConsent, StoryboardProtectionSnapshot, StoryboardWorkProjection } from "./storyboard-preservation.js"

/** POST /books/:label/stages/resume-pages. `pageIds` alone keeps the original
 * active-run Resume semantics. `retry: true` is an expected-idle request for a
 * fresh Retry plan and is refused while a run is active. Consent is the
 * original receipt-bound choice returned by an earlier idle plan, only for a
 * Retry, and only for Storyboard stage or complete layout-switch replacement. */
export const ResumePagesBody = z.object({
  pageIds: SkipPagesBody.shape.pageIds,
  retry: z.literal(true).optional(),
  storyboardConsent: StoryboardConsent.refine(consent => consent.action === "stage" || consent.action === "layout-switch",
    { message: "Only Storyboard stage or layout-switch consent can be confirmed here" }).optional(),
}).strict().refine(body => body.storyboardConsent === undefined || body.retry === true,
  { message: "Storyboard consent requires retry: true", path: ["storyboardConsent"] })
export type ResumePagesBody = z.infer<typeof ResumePagesBody>

/** The canonical read-only projection of the request-owned pair. For the same
 * layout, pages and every plan array are restricted to the requested saved
 * skips; receipts and page objects are the original pair's. A layout switch
 * returns the complete window. Observation, never permission. */
export const ResumePagesStoryboardProtection = StoryboardProtectionSnapshot.extend({
  workProjection: StoryboardWorkProjection,
  workPageIds: z.array(z.string().min(1)),
})
export type ResumePagesStoryboardProtection = z.infer<typeof ResumePagesStoryboardProtection>

/** Active Resume was handed to the running operation's original admission. */
export const ResumePagesActiveResponse = z.object({ ok: z.literal(true) }).strict()
export type ResumePagesActiveResponse = z.infer<typeof ResumePagesActiveResponse>

/** Idle plan data only: nothing was queued, cleared or written. `restored` is
 * the server-selected Storyboard Retry selection; `fromStage`/`toStage` is the
 * stage range to run. When that range includes Sectioning, Sectioning runs
 * the existing book-level missing-fill (every active page without selected
 * Sectioning) and is not limited to `restored`. */
export const ResumePagesIdleResponse = z.object({
  ok: z.literal(true),
  restored: z.array(z.string().min(1)),
  fromStage: StageName,
  toStage: StageName,
  storyboardProtection: ResumePagesStoryboardProtection,
}).strict()
export type ResumePagesIdleResponse = z.infer<typeof ResumePagesIdleResponse>

export const ResumePagesResponse = z.union([ResumePagesIdleResponse, ResumePagesActiveResponse])
export type ResumePagesResponse = z.infer<typeof ResumePagesResponse>
