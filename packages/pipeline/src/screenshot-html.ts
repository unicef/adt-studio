/**
 * Build a self-contained HTML document from section HTML for screenshot rendering.
 *
 * - Rewrites image src paths to inline base64 data URIs
 * - Inlines Tailwind CSS (built from the section's class usage)
 * - Embeds Merriweather font files as base64 @font-face rules
 */
import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { buildPreviewTailwindCss } from "./tailwind.js"
import {
  buildInlineFontCss,
  type ScreenshotReviewResources,
} from "./screenshot-resources.js"
import { normalizeSectionRoles, promoteFirstHeadingToH1 } from "./html-semantics.js"
import { dirAttr } from "./language-context.js"

export interface BuildScreenshotHtmlOptions {
  /** The section HTML fragment (content inside <body>). */
  sectionHtml: string
  /** Book label, used to match image src paths for rewriting. */
  label: string
  /** Map of imageId → base64 data for inline embedding. */
  images: Map<string, { base64: string }>
  /**
   * Path to the web assets directory (fonts, tailwind CSS entry, etc), read on
   * every call. Ignored, and may be omitted, when `screenshotResources` is set.
   */
  webAssetsDir?: string
  /**
   * Resources captured once by `prepareStoryboardReviewResources`. When set,
   * the stylesheet, fonts and class-scan sources come from the handle and the
   * web assets directory is never read: a handle that is not frozen makes this
   * call throw `ScreenshotResourcesNotFrozenError`. Images, typography and the
   * document shell are unaffected.
   */
  screenshotResources?: ScreenshotReviewResources
  /** HTML lang attribute. Defaults to "en". */
  language?: string
  /**
   * Book typography CSS (fixed size per text role). Appended to the compiled
   * Tailwind CSS so screenshot review sees the same fixed sizes the packaged
   * book uses — otherwise the reviewer would "correct" sizes that the final
   * bundle pins, causing drift.
   */
  typographyCss?: string
  /** Base URL used to resolve relative assets preserved from imported HTML. */
  baseHref?: string
  /** Additional stylesheets required by an imported book presentation. */
  stylesheets?: string[]
  /** Classes preserved from an imported page's #content shell. */
  contentClassName?: string
}

/**
 * Produce a complete, self-contained HTML document suitable for headless screenshot rendering.
 * All external resources (CSS, fonts, images) are inlined so no network/file access is needed.
 */
export async function buildScreenshotHtml(
  options: BuildScreenshotHtmlOptions
): Promise<string> {
  const {
    sectionHtml,
    label,
    images,
    webAssetsDir,
    screenshotResources,
    language = "en",
    typographyCss,
    baseHref,
    stylesheets = [],
    contentClassName,
  } = options

  // Rewrite image src attributes to inline base64 data URIs
  const htmlWithInlineImages = normalizeSectionRoles(rewriteImageSrcs(sectionHtml, label, images))

  // A handle is the only source of resources when one is given. Its builds
  // throw rather than fall back to the directory if it is not frozen.
  const resources = screenshotResources
  const liveDir = (): string => {
    if (webAssetsDir === undefined) throw new Error("buildScreenshotHtml needs webAssetsDir or screenshotResources")
    return webAssetsDir
  }

  const normalizedHtml = promoteFirstHeadingToH1(htmlWithInlineImages)

  // Detect if the section contains FITB blank markers that need hydration
  const hasFitbMarkers = /\[\[blank:item-\d+/.test(normalizedHtml)

  const contentBlock = /^\s*<div\b[^>]*\bid="content"/.test(normalizedHtml)
    ? normalizedHtml
    : `<div id="content"${contentClassName ? ` class="${escapeAttr(contentClassName)}"` : ""}>
  ${normalizedHtml}
  </div>`

  // Compile the same normalized, image-inlined section as live preview.
  // Document and content wrappers are assembled afterwards, not scan inputs.
  const tailwindCss = resources
    ? await resources.buildTailwindCss(htmlWithInlineImages, typographyCss)
    : await buildPreviewTailwindCss(htmlWithInlineImages, liveDir(), typographyCss)

  // Build inline font-face CSS with base64-encoded font files
  const fontCss = resources
    ? resources.fontCss()
    : buildInlineFontCss(readLiveInlineFonts(liveDir()))

  return `<!DOCTYPE html>
<html lang="${escapeAttr(language)}"${dirAttr(language)}>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="${baseHref ? escapeAttr(importedPresentationContentSecurityPolicy(baseHref)) : SCREENSHOT_CONTENT_SECURITY_POLICY}" />
  ${baseHref ? `<base href="${escapeAttr(baseHref)}" />` : ""}
  <style>${tailwindCss}</style>
  <style>${fontCss}</style>
  ${stylesheets.map((href) => `<link rel="stylesheet" href="${escapeAttr(href)}" />`).join("\n  ")}
</head>
<body class="${SCREENSHOT_BODY_CLASS}">
  <main class="${SCREENSHOT_MAIN_CLASS}">
    ${contentBlock}
  </main>
${hasFitbMarkers ? FITB_HYDRATION_SCRIPT : ""}
</body>
</html>`
}

/**
 * Rewrite `<img src="/api/books/{label}/images/{imageId}">` to
 * `<img src="data:image/jpeg;base64,...">` using the provided images map.
 *
 * The source label is intentionally allowed to differ from `label`: imported
 * projects are first projected in a temporary workspace, and older imports
 * may still contain that temporary URL. The image id remains the stable book
 * entity identifier.
 */
function rewriteImageSrcs(
  html: string,
  label: string,
  images: Map<string, { base64: string }>
): string {
  // Match src attributes pointing to the book's image API endpoint
  const pattern = new RegExp(
    `src=["']/api/books/(?:${escapeRegex(label)}|[^/"']+)/images/([^"'?#]+)(?:[?#][^"']*)?["']`,
    "g"
  )
  return html.replace(pattern, (_match, imageId: string) => {
    let decodedImageId = imageId
    try {
      decodedImageId = decodeURIComponent(imageId)
    } catch {
      // Keep the literal path segment when it is not valid URI encoding.
    }
    const img = images.get(decodedImageId)
    if (img) {
      return `src="data:image/jpeg;base64,${img.base64}"`
    }
    // If no base64 data available, leave as-is (will show broken image)
    return _match
  })
}

/** Legacy live-preview font reads; admitted review uses its held handle. */
function readLiveInlineFonts(webAssetsDir: string) {
  const read = (name: string): Buffer | null => {
    const file = path.join(webAssetsDir, "fonts", name)
    return fs.existsSync(file) ? fs.readFileSync(file) : null
  }
  return { regular: read("Merriweather-VariableFont.woff2"), italic: read("Merriweather-Italic-VariableFont.woff2") }
}

/** Classes of the screenshot document's own shell around `#content`. */
export const SCREENSHOT_BODY_CLASS = "min-h-screen flex items-center justify-center"
export const SCREENSHOT_MAIN_CLASS = "w-full"
/** Classes the FITB hydration script gives the inputs it creates. They exist
 * only inside the script, never in the section HTML. */
export const SCREENSHOT_FITB_INPUT_CLASS =
  "fitb-inline-input inline-block mx-1 px-1 py-0.5 border-b-2 border-gray-400 bg-transparent text-center"

/**
 * Markup carrying every class the screenshot document uses outside the
 * `#content` block: the shell elements and the hydrated FITB input. Retained
 * for shell identity under the existing exported name, not a compiler input.
 * Shell utilities come from the runtime source or bundle scan, as in live preview.
 */
export const SCREENSHOT_SHELL_SCAN_SOURCE = [
  `<body class="${SCREENSHOT_BODY_CLASS}">`,
  `<main class="${SCREENSHOT_MAIN_CLASS}"></main>`,
  `<input class="${SCREENSHOT_FITB_INPUT_CLASS}" />`,
  "</body>",
].join("\n")

/**
 * Minimal inline script that hydrates [[blank:item-N]] markers into styled
 * <input> elements for screenshot rendering. This mirrors the runtime
 * hydrateFitbSentences() logic but without event listeners or accessibility
 * features — purely visual so the visual review LLM sees actual input fields.
 */
const FITB_HYDRATION_SCRIPT_CONTENT = `(function() {
  function replaceBlanks(html) {
    return html.replace(
      /\\[\\[blank:item-(\\d+)(?::([^\\]]+))?\\]\\]/g,
      function(_, itemNum, hint) {
        var charWidth = hint ? Math.max(hint.length + 2, 6) : 8;
        var valueAttr = hint ? ' placeholder="' + hint.replace(/"/g, '&quot;') + '"' : '';
        return '<input type="text"'
          + ' class="${SCREENSHOT_FITB_INPUT_CLASS}"'
          + ' style="width: ' + charWidth + 'ch; min-width: 4ch; max-width: 100%;"'
          + ' data-activity-item="item-' + itemNum + '"'
          + valueAttr + ' />';
      }
    );
  }

  // Pass 1: replace inside [data-id] elements (the canonical text containers).
  var dataIdEls = document.querySelectorAll('[data-id]');
  dataIdEls.forEach(function(el) {
    if (el.innerHTML.indexOf('[[blank:') === -1) return;
    el.innerHTML = replaceBlanks(el.innerHTML);
  });

  // Pass 2: catch any remaining markers that appeared in plain wrapper elements
  // without their own data-id (text nodes directly inside <p>/<div>/<li>/<span>).
  // Walk all leaf-ish elements and only touch those still containing markers.
  var all = document.querySelectorAll('*');
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
    if (el.innerHTML.indexOf('[[blank:') === -1) continue;
    // Only rewrite if no descendant still contains the marker — process leaves only.
    var hasDescendantMarker = false;
    var children = el.children;
    for (var j = 0; j < children.length; j++) {
      if (children[j].innerHTML && children[j].innerHTML.indexOf('[[blank:') !== -1) {
        hasDescendantMarker = true;
        break;
      }
    }
    if (hasDescendantMarker) continue;
    el.innerHTML = replaceBlanks(el.innerHTML);
  }
})();`

export const FITB_HYDRATION_SCRIPT = `<script>${FITB_HYDRATION_SCRIPT_CONTENT}</script>`

const fitbHydrationScriptHash = createHash("sha256")
  .update(FITB_HYDRATION_SCRIPT_CONTENT)
  .digest("base64")

/**
 * Identity of the screenshot shell and FITB hydration: what the document adds
 * around the page content. It is code, not a captured resource, so a review
 * descriptor does not cover it; a recipe composes it explicitly.
 */
export const SCREENSHOT_SHELL_DEFINITION_DIGEST = createHash("sha256")
  .update(JSON.stringify({
    definition: "storyboard-screenshot-shell-v1",
    // Historical field name: identifies shell markup, not compiler input.
    scanSource: SCREENSHOT_SHELL_SCAN_SOURCE,
    hydration: FITB_HYDRATION_SCRIPT_CONTENT,
  }))
  .digest("hex")

export const SCREENSHOT_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "img-src data:",
  "font-src data:",
  "style-src 'unsafe-inline'",
  `script-src 'sha256-${fitbHydrationScriptHash}'`,
  "connect-src 'none'",
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ")

/**
 * An imported ADT renders against its own published stylesheets, so its
 * `baseHref` origin (the local API) is the one extra source allowed for styles,
 * fonts, images and `<base>`; scripts stay limited to the FITB hydration hash.
 * Every other screenshot uses SCREENSHOT_CONTENT_SECURITY_POLICY unchanged.
 */
export function importedPresentationContentSecurityPolicy(baseHref: string): string {
  const origin = new URL(baseHref).origin
  return SCREENSHOT_CONTENT_SECURITY_POLICY
    .replace("img-src data:", `img-src data: ${origin}`)
    .replace("font-src data:", `font-src data: ${origin}`)
    .replace("style-src 'unsafe-inline'", `style-src 'unsafe-inline' ${origin}`)
    .replace("base-uri 'none'", `base-uri ${origin}`)
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;")
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
