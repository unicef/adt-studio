import type { ScreenshotResourceEvidence } from "@adt/types"

export interface InlineFonts {
  regular: Buffer | null
  italic: Buffer | null
}

/**
 * Captured screenshot resources. Obtain one from
 * `prepareStoryboardReviewResources`. Runtime transport is added separately.
 */
export interface ScreenshotReviewResources {
  readonly kind: "screenshot-review-resources"
  /** Directory the resources were captured from. The handle never reads it again. */
  readonly webAssetsDir: string
  /**
   * True when the capture is complete and certified. False means the handle
   * cannot be used and every build throws. A released handle retains its
   * historical evidence, but that evidence does not make the handle live.
   */
  readonly frozen: boolean
  /** Receipt for what was captured. Not part of any LLM request or cache key. */
  readonly evidence: ScreenshotResourceEvidence
  /**
   * Set only by a handle that compiles with Tailwind's implicit base-directory
   * scan off (`storyboard-review-resources.ts`). Its builds see class names
   * in the held HTML and declared resource sources. Renderer integration must
   * pass the same HTML as live preview before adding the screenshot shell;
   * this handle does not inject additional shell class candidates.
   */
  readonly sourceScope?: string
  /** Throws `ScreenshotResourcesNotFrozenError` unless `frozen`. Reads nothing. */
  assertFrozen(): void
  /**
   * Tailwind CSS for `contentHtml`, with the book's typography CSS appended,
   * compiled from the captured bytes. Throws `ScreenshotResourcesNotFrozenError`
   * when the handle is not frozen or the build read anything but those bytes.
   */
  buildTailwindCss(contentHtml: string, typographyCss?: string): Promise<string>
  /** Inline `@font-face` CSS from the captured fonts. Throws
   *  `ScreenshotResourcesNotFrozenError` when the handle is not frozen. */
  fontCss(): string
}

/** The handle's resources are not, or are no longer, a complete frozen capture. */
export class ScreenshotResourcesNotFrozenError extends Error {
  readonly code = "SCREENSHOT_RESOURCES_NOT_FROZEN"
  constructor(detail: string, readonly gaps: readonly string[] = []) {
    super(`Screenshot resources are not frozen: ${detail}`)
    this.name = "ScreenshotResourcesNotFrozenError"
  }
}

/** `@font-face` rules with the font files inlined, plus the family default. */
export function buildInlineFontCss(fonts: InlineFonts): string {
  const rules: string[] = []
  const face = (data: Buffer, style: "normal" | "italic") => `@font-face {
  font-family: 'Merriweather';
  src: url('data:font/woff2;base64,${data.toString("base64")}') format('woff2');
  font-weight: 300 800;
  font-style: ${style};
  font-display: swap;
}`
  if (fonts.regular) rules.push(face(fonts.regular, "normal"))
  if (fonts.italic) rules.push(face(fonts.italic, "italic"))
  rules.push(`body, p, h1, h2, h3, h4, h5, h6, span, div, button, input, textarea, select {
  font-family: "Merriweather", serif;
}`)
  return rules.join("\n")
}

/** Handles made by another module of this package (the source-scoped review
 * materializer). Membership is by object identity, so nothing can pose as one. */
const registeredHandles = new WeakSet<object>()

/** Package-internal: not exported from the package index. */
export function registerScreenshotReviewResources(handle: ScreenshotReviewResources): void {
  registeredHandles.add(handle)
}

export function isScreenshotReviewResources(value: unknown): value is ScreenshotReviewResources {
  return (typeof value === "object" && value !== null && registeredHandles.has(value))
}
