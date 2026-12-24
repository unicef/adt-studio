import { z } from "zod"
import { StoryboardConsent, StoryboardProtectionSnapshot } from "./storyboard-preservation.js"
import { AppConfig } from "./config.js"

/** Only emitted after Settings Save is acknowledged. A new run still needs
 * fresh admission; no refusal outcome carries replacement authority. */
export const StoryboardSettingsContextTransition = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ready"), consent: StoryboardConsent }).strict(),
  z.object({ status: z.literal("review-required") }).strict(),
  z.object({ status: z.literal("conflict") }).strict(),
  z.object({ status: z.literal("preparation-failed") }).strict(),
])
export type StoryboardSettingsContextTransition = z.infer<typeof StoryboardSettingsContextTransition>

/** Exact persisted overrides and effective baseline acknowledged by one Save. */
const BookConfigSaveEvidence = z.object({
  storyboardSettingsDigest: z.string().optional(),
  storyboardProtection: StoryboardProtectionSnapshot.optional(),
  storyboardContextTransition: StoryboardSettingsContextTransition.optional(),
  storyboardProtectionUnavailable: z.never().optional(),
  savedState: z.never().optional(),
})
/** The write completed, but persisted configuration could not be read back.
 * No request values may masquerade as an authoritative saved baseline. */
export const BookConfigSavedStateUnavailable = z.object({
  savedState: z.literal("unavailable"),
  config: z.never().optional(),
  activeConfig: z.never().optional(),
  storyboardSettingsDigest: z.never().optional(),
  storyboardProtection: z.never().optional(),
  storyboardContextTransition: z.never().optional(),
  storyboardProtectionUnavailable: z.never().optional(),
}).strict()
export type BookConfigSavedStateUnavailable = z.infer<typeof BookConfigSavedStateUnavailable>

const SavedConfig = z.object({
  config: z.record(z.string(), z.unknown()),
  activeConfig: z.object({ merged: AppConfig, hasBookOverride: z.boolean() }),
})
export const BookConfigSaveReceipt = z.union([
  BookConfigSaveEvidence.merge(SavedConfig),
  BookConfigSaveEvidence.merge(SavedConfig).extend({
    storyboardProtectionUnavailable: z.literal(true),
    storyboardProtection: z.never().optional(),
    storyboardContextTransition: z.never().optional(),
  }),
  BookConfigSavedStateUnavailable,
])
export type BookConfigSaveReceipt = z.infer<typeof BookConfigSaveReceipt>
