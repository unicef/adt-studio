import { createRequire } from "node:module"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Root } from "postcss"
import { parseReaderStylesheet } from "./reader-runtime/stylesheet.js"

/**
 * Tailwind v4 resolves `@import "tailwindcss"` relative to the postcss `from`
 * path. webAssetsDir / book directories don't have their own node_modules,
 * so we place the virtual input beside this module (or the bundled server).
 * Module lookup then finds dependencies beside the bundle or in the source
 * package's parent directory without depending on a development checkout.
 */
const TAILWIND_VIRTUAL_FROM = fileURLToPath(new URL("./_tailwind_input.css", import.meta.url))

export async function buildTailwindCss(
  adtDir: string,
  webAssetsDir: string,
  typographyCss?: string,
  readerGlobalsCss?: string,
): Promise<void> {
  const outputPath = path.join(adtDir, "content", "tailwind_output.css")
  // The .adt-* rules live in @layer components, so they default the role sizes
  // while element-level text-* utilities (utilities layer) keep priority.
  const suffix = typographyCss ? `\n${typographyCss}\n` : ""

  // Use a pre-built stylesheet if webAssetsDir has one. No current build
  // generates it: Electron and Docker both compile the CSS per book below.
  const preBuilt = path.join(webAssetsDir, "tailwind_output.css")
  if (readerGlobalsCss === undefined && fs.existsSync(preBuilt)) {
    fs.copyFileSync(preBuilt, outputPath)
    if (suffix) fs.appendFileSync(outputPath, suffix)
    return
  }

  // Dynamic imports to avoid issues if not installed
  const postcss = (await import("postcss")).default
  // @tailwindcss/postcss is the Tailwind v4 plugin. Theme/colors live in CSS
  // (tailwind_css.css → globals.css) via the @theme inline directive, so the
  // plugin needs no JS-side config.
  const tailwindcss = (await import("@tailwindcss/postcss")).default

  const inputCssPath = path.join(webAssetsDir, "tailwind_css.css")
  const inputCss = fs.existsSync(inputCssPath)
    ? fs.readFileSync(inputCssPath, "utf-8")
    : '@import "tailwindcss";'

  // Inject content sources via @source directives. Tailwind v4 scans only
  // files on disk, so compiled chrome bundles + book HTML files are
  // referenced by absolute path.
  const sourceDirectives = [
    `@source "${toPosix(path.join(adtDir, "**/*.html"))}";`,
    `@source "${toPosix(path.join(adtDir, "**/*.js"))}";`,
  ].join("\n")

  const result = await postcss([tailwindcss({ base: adtDir })]).process(
    await tailwindInput(sourceDirectives, inputCss, readerGlobalsCss),
    { from: TAILWIND_VIRTUAL_FROM },
  )

  fs.writeFileSync(outputPath, result.css + suffix)
}

/** Convert Windows backslashes to forward slashes for `@source` paths. */
export function toPosix(p: string): string {
  return p.replace(/\\/g, "/")
}

async function tailwindInput(sourceDirectives: string, baseCss: string, readerGlobalsCss: string | undefined): Promise<string | Root> {
  if (readerGlobalsCss === undefined) return `${sourceDirectives}\n${baseCss}`
  const postcss = (await import("postcss")).default
  const root = await parseReaderStylesheet(readerGlobalsCss)
  root.prepend(postcss.parse(sourceDirectives).nodes)
  return root
}

/**
 * Build Tailwind CSS for preview and return the CSS string.
 * Scans the given content HTML plus all web asset files for used classes.
 */
export async function buildPreviewTailwindCss(
  contentHtml: string,
  webAssetsDir: string,
  typographyCss?: string,
  reader?: { inputCss?: string; bundlePath: string },
): Promise<string> {
  const postcss = (await import("postcss")).default
  const tailwindcss = (await import("@tailwindcss/postcss")).default

  const inputCssPath = path.join(webAssetsDir, "tailwind_css.css")
  const inputCss = fs.existsSync(inputCssPath)
    ? fs.readFileSync(inputCssPath, "utf-8")
    : '@import "tailwindcss";'

  // Tailwind v4 scans files on disk only — there's no equivalent to v3's
  // `content: [{ raw, extension }]`. For dynamic content (HTML built from
  // the DB rows), write to a temp file and reference it via @source.
  // For chrome classes, scan apps/adt-runtime/src directly so JSX class
  // strings are picked up before they get minified into the bundle.
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "adt-twv4-"))
  const tempHtml = path.join(tempDir, "preview-content.html")
  fs.writeFileSync(tempHtml, contentHtml)

  const sourceDirectives = [
    `@source "${toPosix(tempHtml)}";`,
    `@source "${toPosix(path.resolve(webAssetsDir, "../../apps/adt-runtime/src"))}";`,
    `@source "${toPosix(reader?.bundlePath ?? path.join(webAssetsDir, "base.bundle.min.js"))}";`,
  ].join("\n")

  try {
    const result = await postcss([tailwindcss({ base: webAssetsDir })]).process(
      await tailwindInput(sourceDirectives, inputCss, reader?.inputCss),
      { from: TAILWIND_VIRTUAL_FROM },
    )
    // .adt-* size rules ship in @layer components — text-* utilities keep priority.
    return typographyCss ? `${result.css}\n${typographyCss}\n` : result.css
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

/** One Tailwind compile and the files the compiler says it consumed. */
export interface TailwindCompileResult {
  css: string
  /** Absolute paths reported by the compiler. This is not a complete read
   *  closure: JavaScript plugins/configs can load unreported modules or files. */
  dependencies: string[]
  /** Directories the compiler watches for class sources (glob roots). */
  dirDependencies: string[]
}

/**
 * Run the Tailwind compiler over `input`. `from` anchors `@import` resolution
 * (its directory is the starting point for relative and package imports) and
 * `base` is the directory Tailwind scans for class sources by default.
 *
 * These are compiler observations, not a guarantee of complete input closure.
 * Callers must separately exclude or capture JavaScript module execution.
 */
export async function compileTailwindCss(
  input: string,
  options: { from: string; base: string },
): Promise<TailwindCompileResult> {
  const postcss = (await import("postcss")).default
  const tailwindcss = (await import("@tailwindcss/postcss")).default
  const result = await postcss([tailwindcss({ base: options.base, optimize: false })]).process(input, { from: options.from })
  const dependencies = new Set<string>()
  const dirDependencies = new Set<string>()
  for (const message of result.messages) {
    if (message.type === "dependency" && typeof message.file === "string") dependencies.add(path.resolve(message.file))
    else if (message.type === "dir-dependency" && typeof message.dir === "string") dirDependencies.add(path.resolve(message.dir))
  }
  return { css: result.css, dependencies: [...dependencies], dirDependencies: [...dirDependencies] }
}

/**
 * Directory a preview build resolves the entry stylesheet's imports from: the
 * one holding the virtual input. Package imports (`@import "tailwindcss"`) are
 * looked up in the `node_modules` directories above it.
 */
export function previewPackageResolutionBase(): string {
  return path.dirname(TAILWIND_VIRTUAL_FROM)
}

/** Default stylesheet when a web assets directory ships no `tailwind_css.css`. */
export const DEFAULT_TAILWIND_INPUT_CSS = '@import "tailwindcss";'

/** Where the adt-runtime sources sit relative to a web assets directory. */
export function previewRuntimeSourceDir(webAssetsDir: string): string {
  return path.resolve(webAssetsDir, "../../apps/adt-runtime/src")
}

/** `@source` lines for a preview build: the page content, then the runtime's
 *  sources and its compiled bundle. Shared by the live and frozen builds so both
 *  hand Tailwind the same directives for equivalent locations. */
export function previewSourceDirectives(contentHtmlPath: string, runtimeSourceDir: string, baseBundlePath: string): string {
  return [
    `@source "${toPosix(contentHtmlPath)}";`,
    `@source "${toPosix(runtimeSourceDir)}";`,
    `@source "${toPosix(baseBundlePath)}";`,
  ].join("\n")
}

/** .adt-* size rules ship in @layer components — text-* utilities keep priority. */
export function appendTypographyCss(css: string, typographyCss?: string): string {
  return typographyCss ? `${css}\n${typographyCss}\n` : css
}

/**
 * Versions of the packages that turn stylesheet and scan inputs into CSS. Their
 * code is not captured as bytes, so the version is the evidence; `null` means
 * the package could not be identified.
 */
export function tailwindToolchainVersions(): Record<string, string | null> {
  const here = createRequire(import.meta.url)
  /** The package's own manifest. Packages that do not export `package.json`
   *  are found by walking up from their entry file to the manifest naming them. */
  const manifest = (require: NodeRequire, name: string): { file: string; version: unknown } | null => {
    try {
      const file = require.resolve(`${name}/package.json`)
      return { file, version: JSON.parse(fs.readFileSync(file, "utf8")).version }
    } catch {
      // Not exported: fall through to the entry file.
    }
    try {
      let dir = path.dirname(require.resolve(name))
      for (;;) {
        const file = path.join(dir, "package.json")
        if (fs.existsSync(file)) {
          const parsed = JSON.parse(fs.readFileSync(file, "utf8"))
          if (parsed.name === name) return { file, version: parsed.version }
        }
        const parent = path.dirname(dir)
        if (parent === dir) return null
        dir = parent
      }
    } catch {
      return null
    }
  }
  const version = (require: NodeRequire, name: string): string | null => {
    const value = manifest(require, name)?.version
    return typeof value === "string" ? value : null
  }
  // The scanner and resolver are the plugin's own dependencies, so they are
  // looked up from where the plugin is installed.
  const plugin = manifest(here, "@tailwindcss/postcss")
  const fromPlugin = plugin ? createRequire(plugin.file) : here
  return {
    postcss: version(here, "postcss"),
    tailwindcss: version(here, "tailwindcss"),
    "@tailwindcss/postcss": version(here, "@tailwindcss/postcss"),
    "@tailwindcss/node": version(fromPlugin, "@tailwindcss/node"),
    "@tailwindcss/oxide": version(fromPlugin, "@tailwindcss/oxide"),
  }
}
