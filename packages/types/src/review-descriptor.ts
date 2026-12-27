import { z } from "zod"
import { ReviewReuseCapability } from "./review-reuse-capability.js"
import { ScreenshotResourceEntry } from "./screenshot-resources.js"

const Digest = z.string().regex(/^[a-f0-9]{64}$/)

/**
 * The one way a Storyboard visual review compiles its stylesheet: Tailwind's
 * implicit scan of the base directory is off, and class names come only from
 * sources that are named — the caller's held HTML, the runtime sources, the
 * base bundle and source map, and the stylesheet's own `@source` lines.
 * No extra screenshot-shell class candidates are injected.
 */
export const STORYBOARD_REVIEW_SCOPE_DEFINITION = "storyboard-review-explicit-sources-v2"

/** The read ceiling of one descriptor or one materialization. A caller may ask
 * for less, never for more. */
export const REVIEW_READ_BUDGET_CEILING = Object.freeze({ maxFiles: 5_000, maxBytes: 128 * 1024 * 1024 })

/**
 * Where the review's resources live on this machine. These are local paths:
 * none of them is part of a descriptor, a digest or a recipe.
 */
export const ReviewResourceSource = z.object({
  webAssetsDir: z.string().min(1),
  runtimeSourceDir: z.string().min(1),
  baseBundlePath: z.string().min(1),
  baseBundleMapPath: z.string().min(1),
  entryCssPath: z.string().min(1),
  /** The fonts inlined into the screenshot document: regular, then italic. */
  inlineFontPaths: z.array(z.string().min(1)).readonly(),
  /** Directory package imports of the entry stylesheet resolve from. */
  packageResolutionBase: z.string().min(1),
  scopeDefinition: z.literal(STORYBOARD_REVIEW_SCOPE_DEFINITION),
}).readonly()
export type ReviewResourceSource = z.infer<typeof ReviewResourceSource>

export const ReviewReadBudget = z.object({
  maxFiles: z.number().int().positive(),
  maxBytes: z.number().int().positive(),
}).readonly()
export type ReviewReadBudget = z.infer<typeof ReviewReadBudget>

/** A set of resources whose membership matters: a file added to or removed
 * from it changes what the compiler scans. */
export const ReviewDescriptorNamespace = z.object({
  name: z.string().min(1),
  /** Member names relative to the namespace's root, sorted. */
  entries: z.array(z.string().min(1)).readonly(),
}).readonly()
export type ReviewDescriptorNamespace = z.infer<typeof ReviewDescriptorNamespace>

/** How a process context classified its application stylesheet at startup.
 * Review-resource metadata only: not a page or status category. */
export const ReviewApplicationClassification = z.enum(["shipped-compatible", "identified-custom", "unidentified-custom"])
export type ReviewApplicationClassification = z.infer<typeof ReviewApplicationClassification>

/** An operator-supplied label. Any non-empty string; it is compared and
 * hashed exactly as given, and nothing about its form is assumed. */
export const ReviewApplicationLabel = z.string().min(1)
export type ReviewApplicationLabel = z.infer<typeof ReviewApplicationLabel>

/**
 * What a review application context is created from, once per process.
 * `suppliedIdentity` names a custom configuration; nothing is generated when
 * it is absent. `buildProvenance` is added to the identity and never stands in
 * for a held byte. `source` is for a layout that is not the shipped default
 * and has to describe the same web assets directory.
 */
export const ReviewApplicationContextOptions = z.object({
  webAssetsDir: z.string().min(1),
  suppliedIdentity: ReviewApplicationLabel.nullish(),
  buildProvenance: ReviewApplicationLabel.nullish(),
  source: ReviewResourceSource.optional(),
}).strict().readonly()
export type ReviewApplicationContextOptions = z.infer<typeof ReviewApplicationContextOptions>

/** The identity a context adds to the held bytes of a descriptor. */
export const ReviewApplicationIdentity = z.object({
  suppliedIdentity: ReviewApplicationLabel.nullable(),
  buildProvenance: ReviewApplicationLabel.nullable(),
}).strict().readonly()
export type ReviewApplicationIdentity = z.infer<typeof ReviewApplicationIdentity>

/** One thing in a stylesheet that keeps it from being declarative. */
export const ReviewStylesheetFinding = z.object({
  kind: z.enum([
    /** `@plugin` or `@config`, written plainly. */
    "application-code",
    /** An at-rule whose name is, or continues with, a CSS escape. */
    "escaped-at-rule",
    /** An at-rule this classifier does not know to be declarative. */
    "unrecognized-at-rule",
    /** The stylesheet does not parse. */
    "unparsed-stylesheet",
    /** The stylesheet closure could not be read completely. */
    "unresolved-closure",
  ]),
  /** The at-rule as written, or a short description. */
  name: z.string(),
  line: z.number().int().positive().nullable(),
}).strict().readonly()
export type ReviewStylesheetFinding = z.infer<typeof ReviewStylesheetFinding>

/**
 * Classification of stylesheet text. `declarative` has no findings.
 * `application-code` has only plainly written `@plugin`/`@config`. Anything
 * else is `unrecognized`, which is treated as custom: it lowers reuse and
 * never refuses a render.
 */
export const ReviewStylesheetClassification = z.object({
  kind: z.enum(["declarative", "application-code", "unrecognized"]),
  findings: z.array(ReviewStylesheetFinding).readonly(),
}).strict().readonly()
export type ReviewStylesheetClassification = z.infer<typeof ReviewStylesheetClassification>

/**
 * Evidence of the resources a Storyboard visual review is compiled from.
 *
 * It is evidence only: no paths, no bytes, nothing that renders. `digest` is
 * present exactly when every declared resource was read within the budget and
 * nothing about the stylesheet's dependencies was left unresolved. Without a
 * digest nothing may be treated as current or reused on its strength. With
 * one, reuse additionally needs `reviewReuse.reusable`.
 *
 * The browser, language, viewport and the screenshot shell are not covered;
 * a recipe composes them separately.
 */
export const ReviewDescriptor = z.object({
  definition: z.literal(STORYBOARD_REVIEW_SCOPE_DEFINITION),
  complete: z.boolean(),
  digest: Digest.nullable(),
  /** Why the evidence is incomplete. Empty when `complete`. */
  gaps: z.array(z.string()).readonly(),
  /** One entry per declared resource; `sha256` is null for an absent one. */
  entries: z.array(ScreenshotResourceEntry.readonly()).readonly(),
  namespaces: z.array(ReviewDescriptorNamespace).readonly(),
  /** Package versions of the code that compiles the stylesheet. */
  toolchain: z.record(z.string(), z.string().nullable()).readonly(),
  /**
   * The reuse capability of the application context the descriptor was read
   * under. Independent of `complete`: a custom configuration with no supplied
   * identity has complete bytes and is not reusable.
   */
  reviewReuse: ReviewReuseCapability,
}).readonly().refine(
  value => value.complete === (value.digest !== null) && value.complete === (value.gaps.length === 0),
  "A digest is present exactly when the descriptor is complete and has no gaps")
export type ReviewDescriptor = z.infer<typeof ReviewDescriptor>
