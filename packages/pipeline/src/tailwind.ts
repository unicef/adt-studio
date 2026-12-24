import { createRequire } from "node:module"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL, fileURLToPath } from "node:url"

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
): Promise<void> {
  const outputPath = path.join(adtDir, "content", "tailwind_output.css")
  // The .adt-* rules live in @layer components, so they default the role sizes
  // while element-level text-* utilities (utilities layer) keep priority.
  const suffix = typographyCss ? `\n${typographyCss}\n` : ""

  // Use a pre-built stylesheet if webAssetsDir has one. No current build
  // generates it: Electron and Docker both compile the CSS per book below.
  const preBuilt = path.join(webAssetsDir, "tailwind_output.css")
  if (fs.existsSync(preBuilt)) {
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
    `${sourceDirectives}\n${inputCss}`,
    { from: TAILWIND_VIRTUAL_FROM },
  )

  fs.writeFileSync(outputPath, result.css + suffix)
}

/** Convert Windows backslashes to forward slashes for `@source` paths. */
export function toPosix(p: string): string {
  return p.replace(/\\/g, "/")
}

/**
 * Build Tailwind CSS for preview and return the CSS string.
 * Scans the given content HTML plus all web asset files for used classes.
 */
export async function buildPreviewTailwindCss(
  contentHtml: string,
  webAssetsDir: string,
  typographyCss?: string,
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
    `@source "${toPosix(path.join(webAssetsDir, "base.bundle.min.js"))}";`,
  ].join("\n")

  try {
    const result = await postcss([tailwindcss({ base: webAssetsDir })]).process(
      `${sourceDirectives}\n${inputCss}`,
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
  options: { from: string; base: string; heldSources?: {
    roots: readonly string[]
    generatedNegations: readonly { pattern: string; negated: boolean }[]
    required: readonly { pattern: string; negated: boolean }[]
  } },
): Promise<TailwindCompileResult> {
  if (options.heldSources) return compileHeldApplicationCss(input, options, options.heldSources)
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

/** Context-only bridge: remove fixed application declarations before the
 * installed native scanner is constructed. The PostCSS wrapper has no source
 * filtering hook. Compiler discovery is not arbitrary-module read closure. */
async function compileHeldApplicationCss(
  input: string,
  options: { from: string; base: string },
  held: { roots: readonly string[]; generatedNegations: readonly { pattern: string; negated: boolean }[]; required: readonly { pattern: string; negated: boolean }[] },
): Promise<TailwindCompileResult> {
  const here = createRequire(import.meta.url)
  const postcssRequire = createRequire(here.resolve("@tailwindcss/postcss"))
  const nodeEntry = postcssRequire.resolve("@tailwindcss/node")
  type Source = { base: string; pattern: string; negated: boolean }
  const { compile, Polyfills, Features } = await import(pathToFileURL(nodeEntry).href) as {
    Polyfills: { All: number; AtProperty: number }
    Features: { Utilities: number }
    compile(input: string, options: { base: string; from: string; shouldRewriteUrls: boolean; polyfills: number; onDependency(file: string): void }): Promise<{
      root: "none" | { base: string; pattern: string } | null
      sources: Source[]
      features: number
      build(candidates: string[]): string
    }>
  }
  const { Scanner } = await import(pathToFileURL(postcssRequire.resolve("@tailwindcss/oxide")).href) as {
    Scanner: new (options: { sources: Source[] }) => { scan(): string[]; files: string[]; globs: Array<{ base: string; pattern: string }> }
  }
  const dependencies = new Set<string>()
  const compiled = await compile(input, { base: path.dirname(options.from), from: options.from,
    shouldRewriteUrls: true, polyfills: options.from.endsWith(".module.css") ? Polyfills.All ^ Polyfills.AtProperty : Polyfills.All,
    onDependency: file => { dependencies.add(path.resolve(file)) } })
  if (compiled.features & Features.Utilities && compiled.root !== "none") throw new Error("the implicit base-directory scan was not switched off")
  const absolute = (source: { base: string; pattern: string; negated: boolean }) => ({
    pattern: toPosix(path.isAbsolute(source.pattern) ? source.pattern : path.resolve(source.base, source.pattern)),
    negated: source.negated,
  })
  const key = (source: { pattern: string; negated: boolean }) => JSON.stringify([source.pattern, source.negated])
  const observed = compiled.sources.map(absolute)
  // Fixed config declarations and the collection's generated live-location
  // negations are accounted separately from rewritten held declarations.
  // Negation and multiplicity matter: a getter cannot add/toggle an already
  // known pattern and have the extra declaration silently filtered away.
  const expected = new Map<string, number>()
  const patterns = new Set<string>()
  for (const source of [...held.required, ...held.generatedNegations]) {
    expected.set(key(source), (expected.get(key(source)) ?? 0) + 1)
    patterns.add(source.pattern)
  }
  for (const source of observed.filter(source => patterns.has(source.pattern))) {
    const remaining = expected.get(key(source)) ?? 0
    if (remaining === 0) throw new Error("the application declared different class sources than at process initialization")
    expected.set(key(source), remaining - 1)
  }
  if ([...expected.values()].some(count => count !== 0)) {
    throw new Error("the application declared different class sources than at process initialization")
  }
  const sources = compiled.sources.filter(source => !patterns.has(absolute(source).pattern))
  // All remaining declarations must point into the private snapshot or page
  // staging. Changed application declarations cannot reach the scanner first.
  for (const source of sources) {
    const at = absolute(source).pattern
    const parts = at.split("/")
    const firstGlob = parts.findIndex(part => /[*?{}[\]!]/.test(part))
    const prefix = (firstGlob < 0 ? parts : parts.slice(0, firstGlob)).join("/")
    let target = path.resolve(prefix || "/")
    const missing: string[] = []
    for (;;) {
      try { target = path.join(fs.realpathSync(target), ...missing.reverse()); break }
      catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error
        const parent = path.dirname(target)
        if (parent === target) throw error
        missing.push(path.basename(target)); target = parent
      }
    }
    if (!held.roots.some(root => target === root || path.relative(root, target) !== ".." &&
      !path.relative(root, target).startsWith(`..${path.sep}`) && !path.isAbsolute(path.relative(root, target)))) {
      throw new Error("the application declared different class sources than at process initialization")
    }
  }
  const scanner = new Scanner({ sources })
  const candidates = compiled.features & Features.Utilities ? scanner.scan() : []
  for (const file of scanner.files) dependencies.add(path.resolve(file))
  const dirDependencies = new Set<string>()
  for (const glob of scanner.globs) {
    if (glob.pattern === "") dependencies.add(path.resolve(glob.base))
    else dirDependencies.add(path.resolve(glob.base))
  }
  return { css: compiled.build(candidates), dependencies: [...dependencies], dirDependencies: [...dirDependencies] }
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

/** Explicit sources for a held review build: page HTML, runtime source,
 *  compiled bundle and optional map. The legacy live preview remains separate. */
export function previewSourceDirectives(contentHtmlPath: string, runtimeSourceDir: string, baseBundlePath: string, baseBundleMapPath?: string): string {
  return [
    `@source "${toPosix(contentHtmlPath)}";`,
    `@source "${toPosix(runtimeSourceDir)}";`,
    `@source "${toPosix(baseBundlePath)}";`,
    ...(baseBundleMapPath ? [`@source "${toPosix(baseBundleMapPath)}";`] : []),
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
