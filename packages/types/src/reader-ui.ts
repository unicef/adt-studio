/**
 * Reader UI customization — the look and layout of the reader chrome
 * (`apps/adt-runtime`) that an author picks in Studio's "Reader" step.
 *
 * Deliberately free of zod: the runtime bundle imports this module through the
 * `@adt/types/reader-ui` subpath and must not pull a schema library into every
 * book. The matching zod schema lives in `reader-ui-schema.ts` and is checked
 * against these types at compile time.
 *
 * Stored as the reader source file `src/reader-ui.json` (a versioned
 * `reader-source` override per book, see SPEC-0027), which the runtime imports
 * at build time.
 */

/** shadcn colour tokens the chrome reads (see adt-runtime `globals.css`). */
export const READER_COLOR_TOKENS = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "border",
  "input",
  "ring",
] as const
export type ReaderColorToken = (typeof READER_COLOR_TOKENS)[number]
export type ReaderColorTokens = Partial<Record<ReaderColorToken, string>>

export const READER_DOCK_POSITIONS = ["bottom", "top", "left", "right"] as const
export type ReaderDockPosition = (typeof READER_DOCK_POSITIONS)[number]

export const READER_DOCK_WIDTHS = ["full", "compact"] as const
export type ReaderDockWidth = (typeof READER_DOCK_WIDTHS)[number]

export const READER_DOCK_ALIGNS = ["spread", "center"] as const
export type ReaderDockAlign = (typeof READER_DOCK_ALIGNS)[number]

/** `popover`: a floating card anchored to its dock button (the default).
 *  `drawer`: a full-height side panel. */
export const READER_PANEL_STYLES = ["popover", "drawer"] as const
export type ReaderPanelStyle = (typeof READER_PANEL_STYLES)[number]

export const READER_PANEL_SIDES = ["left", "right"] as const
export type ReaderPanelSide = (typeof READER_PANEL_SIDES)[number]

/** `overlay`: the drawer floats over the book.
 *  `push`: the drawer takes its width from the book, which reflows beside it. */
export const READER_PANEL_BEHAVIORS = ["overlay", "push"] as const
export type ReaderPanelBehavior = (typeof READER_PANEL_BEHAVIORS)[number]

/** How dock buttons present themselves: the glyph, the glyph and its name, or the name. */
export const READER_BUTTON_STYLES = ["icon", "icon-label", "label"] as const
export type ReaderButtonStyle = (typeof READER_BUTTON_STYLES)[number]

export const READER_FONTS = ["default", "rounded", "serif", "mono"] as const
export type ReaderFont = (typeof READER_FONTS)[number]

export const READER_SIZES = ["sm", "md", "lg"] as const
export type ReaderSize = (typeof READER_SIZES)[number]

/** Text size presets as a percentage of the default; a custom text size is a percentage in this range. */
export const READER_TEXT_PERCENT: Record<ReaderSize, number> = { sm: 90, md: 100, lg: 115 }
export const READER_TEXT_PERCENT_MIN = 50
export const READER_TEXT_PERCENT_MAX = 200

/** Icon size presets in px (see adt-runtime globals.css); a custom icon size is px in this range. */
export const READER_ICON_PX: Record<ReaderSize, number> = { sm: 20, md: 24, lg: 32 }
export const READER_ICON_PX_MIN = 12
export const READER_ICON_PX_MAX = 64

/** A preset, or a custom value: a percentage for text, px for icons. */
export type ReaderSizeValue = ReaderSize | number

export function readerTextPercent(size: ReaderSizeValue | undefined): number {
  if (typeof size === "number") return Math.min(READER_TEXT_PERCENT_MAX, Math.max(READER_TEXT_PERCENT_MIN, size))
  return READER_TEXT_PERCENT[size ?? "md"]
}

export function readerIconPx(size: ReaderSizeValue | undefined): number {
  if (typeof size === "number") return Math.min(READER_ICON_PX_MAX, Math.max(READER_ICON_PX_MIN, size))
  return READER_ICON_PX[size ?? "md"]
}

const TAILWIND_TEXT_SIZES_REM = { xs: 0.75, sm: 0.875, base: 1, lg: 1.125, xl: 1.25, "2xl": 1.5 } as const

export const READER_TOOLBAR_ITEMS = ["glossary", "audio", "sign-language", "language", "settings"] as const
export type ReaderToolbarItem = (typeof READER_TOOLBAR_ITEMS)[number]

/** The author's order first (unknown and repeated entries dropped), then any item it leaves out. */
export function resolveToolbarOrder(order: readonly string[] | null | undefined): ReaderToolbarItem[] {
  const known = (order ?? []).filter((item): item is ReaderToolbarItem => (READER_TOOLBAR_ITEMS as readonly string[]).includes(item))
  return [...new Set([...known, ...READER_TOOLBAR_ITEMS])]
}

/** Google Fonts family names are letters, digits and spaces; anything else could escape the CSS or URL. */
const GOOGLE_FONT_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 ]{0,63}$/

export function isSafeGoogleFontFamily(family: string): boolean {
  return GOOGLE_FONT_FAMILY.test(family)
}

export { googleFontsCss2Url } from "./google-fonts.js"

export const READER_HIDEABLE_FEATURES = [
  "glossary",
  "readAloud",
  "autoplay",
  "describeImages",
  "signLanguage",
  "easyRead",
] as const
export type ReaderHideableFeature = (typeof READER_HIDEABLE_FEATURES)[number]

export const READER_CUSTOMIZABLE_SETTINGS = [
  "theme",
  "iconSize",
  "reduceMotion",
  "highlight",
  "autoHideMenus",
] as const
export type ReaderCustomizableSetting = (typeof READER_CUSTOMIZABLE_SETTINGS)[number]

export interface ReaderUiFeatures {
  /** Features the reader never sees, even when the book has their content. */
  hidden?: ReaderHideableFeature[]
  /** Settings the reader cannot change: their control is removed from Settings. */
  locked?: ReaderCustomizableSetting[]
}

export interface ReaderUiLayout {
  dock_position?: ReaderDockPosition
  dock_width?: ReaderDockWidth
  dock_align?: ReaderDockAlign
  panel_style?: ReaderPanelStyle
  panel_side?: ReaderPanelSide
  panel_behavior?: ReaderPanelBehavior
  button_style?: ReaderButtonStyle
}

export interface ReaderUi {
  layout?: ReaderUiLayout
  /** Colour overrides for the light chrome. Unset tokens keep the default. */
  light?: ReaderColorTokens
  /** Colour overrides for the dark chrome. Unset tokens keep the default. */
  dark?: ReaderColorTokens
  /** Base corner radius in rem (shadcn `--radius`). */
  radius?: number
  font?: ReaderFont
  /** A Google Fonts family for the reader interface; bundled into the book when it is packaged. Wins over `font`. */
  google_font?: string
  /** Size of the reader interface's text. */
  text_size?: ReaderSizeValue
  /** Icon size readers start with; they can still change it unless it is locked. */
  icon_size?: ReaderSizeValue
  toolbar_order?: ReaderToolbarItem[]
  features?: ReaderUiFeatures
}

export const READER_RADIUS_MIN = 0
export const READER_RADIUS_MAX = 2
export const DEFAULT_READER_RADIUS = 0.625

export const DEFAULT_READER_LAYOUT: Required<ReaderUiLayout> = {
  dock_position: "bottom",
  dock_width: "full",
  dock_align: "spread",
  panel_style: "popover",
  panel_side: "left",
  panel_behavior: "overlay",
  button_style: "icon",
}

/**
 * The shadcn neutral palette the runtime ships with, restated so an editor can
 * show the effective value of a token the author has not overridden. Must stay
 * in step with `apps/adt-runtime/src/styles/globals.css`.
 */
export const DEFAULT_READER_COLORS: Record<"light" | "dark", Record<ReaderColorToken, string>> = {
  light: {
    background: "oklch(1 0 0)",
    foreground: "oklch(0.145 0 0)",
    card: "oklch(1 0 0)",
    "card-foreground": "oklch(0.145 0 0)",
    popover: "oklch(1 0 0)",
    "popover-foreground": "oklch(0.145 0 0)",
    primary: "oklch(0.205 0 0)",
    "primary-foreground": "oklch(0.985 0 0)",
    secondary: "oklch(0.97 0 0)",
    "secondary-foreground": "oklch(0.205 0 0)",
    muted: "oklch(0.97 0 0)",
    "muted-foreground": "oklch(0.556 0 0)",
    accent: "oklch(0.97 0 0)",
    "accent-foreground": "oklch(0.205 0 0)",
    destructive: "oklch(0.577 0.245 27.325)",
    border: "oklch(0.922 0 0)",
    input: "oklch(0.922 0 0)",
    ring: "oklch(0.708 0 0)",
  },
  dark: {
    background: "oklch(0.145 0 0)",
    foreground: "oklch(0.985 0 0)",
    card: "oklch(0.205 0 0)",
    "card-foreground": "oklch(0.985 0 0)",
    popover: "oklch(0.269 0 0)",
    "popover-foreground": "oklch(0.985 0 0)",
    primary: "oklch(0.922 0 0)",
    "primary-foreground": "oklch(0.205 0 0)",
    secondary: "oklch(0.269 0 0)",
    "secondary-foreground": "oklch(0.985 0 0)",
    muted: "oklch(0.269 0 0)",
    "muted-foreground": "oklch(0.708 0 0)",
    accent: "oklch(0.371 0 0)",
    "accent-foreground": "oklch(0.985 0 0)",
    destructive: "oklch(0.704 0.191 22.216)",
    border: "oklch(1 0 0 / 10%)",
    input: "oklch(1 0 0 / 15%)",
    ring: "oklch(0.556 0 0)",
  },
}

export const READER_FONT_STACKS: Record<Exclude<ReaderFont, "default">, string> = {
  rounded: 'ui-rounded, "SF Pro Rounded", "Nunito", "Varela Round", "Quicksand", system-ui, sans-serif',
  serif: 'ui-serif, Georgia, Cambria, "Times New Roman", serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
}

/**
 * A CSS colour value safe to interpolate into a stylesheet: hex, a colour
 * keyword, or a colour function. Rejects anything that could close the
 * declaration (`;`, `{`, `}`), open a comment, or reach a URL.
 */
const SAFE_CSS_COLOR = /^(?!.*(?:url|expression|\/\*))[#a-zA-Z0-9(),.%\s/+-]{1,64}$/i

export function isSafeReaderCssColor(value: string): boolean {
  return SAFE_CSS_COLOR.test(value.trim())
}

/** The chrome roots: the dock and its popovers/drawers both portal here. */
const CHROME_ROOTS = ["#interface-container", "#nav-container"] as const

/** Same selector as the chrome rule in assets/adt/fonts.css, so the author's font wins it on every element. */
const ICON_FONT_CLASSES = [".fa", ".fas", ".far", ".fab", ".fa-solid", ".fa-regular", ".fa-brands"]
const CHROME_TEXT_SELECTOR = CHROME_ROOTS.flatMap((root) => [root, `${root} *${ICON_FONT_CLASSES.map((cls) => `:not(${cls})`).join("")}`]).join(", ")

function readerFontStack(ui: ReaderUi): string | null {
  if (ui.google_font && isSafeGoogleFontFamily(ui.google_font)) return `'${ui.google_font}', system-ui, sans-serif`
  if (ui.font && ui.font !== "default" && READER_FONT_STACKS[ui.font]) return READER_FONT_STACKS[ui.font]
  return null
}

function tokenDeclarations(tokens: ReaderColorTokens | undefined): string[] {
  if (!tokens) return []
  const out: string[] = []
  for (const token of READER_COLOR_TOKENS) {
    const value = tokens[token]
    if (typeof value !== "string" || !isSafeReaderCssColor(value)) continue
    out.push(`--${token}: ${value.trim()};`)
  }
  return out
}

function clampRadius(radius: number): number {
  return Math.min(READER_RADIUS_MAX, Math.max(READER_RADIUS_MIN, radius))
}

/**
 * Stylesheet that applies a reader UI's tokens to the chrome only — the book
 * content keeps its own palette, exactly as the light/dark theme switch does.
 * Light overrides are scoped with `:not(.dark)` so they never leak into dark
 * mode when the author customised only one of the two.
 *
 * Shared by packaging (baked into the bundle's CSS, so there is no flash of the
 * default chrome) and the runtime (live updates from the Studio editor).
 */
export function buildReaderUiCss(ui: ReaderUi | null | undefined): string {
  if (!ui) return ""
  const rules: string[] = []
  const all = CHROME_ROOTS.join(", ")
  const light = CHROME_ROOTS.map((root) => `${root}:not(.dark)`).join(", ")
  const dark = CHROME_ROOTS.map((root) => `${root}.dark`).join(", ")

  const shared: string[] = []
  if (typeof ui.radius === "number" && Number.isFinite(ui.radius)) {
    shared.push(`--radius: ${clampRadius(ui.radius)}rem;`)
  }
  const scale = readerTextPercent(ui.text_size) / 100
  if (scale !== 1) {
    for (const [name, rem] of Object.entries(TAILWIND_TEXT_SIZES_REM)) {
      shared.push(`--text-${name}: ${Math.round(rem * scale * 1000) / 1000}rem;`)
    }
  }
  if (typeof ui.icon_size === "number" && Number.isFinite(ui.icon_size)) {
    shared.push(`--adt-icon-size: ${readerIconPx(ui.icon_size)}px;`)
  }
  if (shared.length > 0) rules.push(`${all} { ${shared.join(" ")} }`)
  const fontStack = readerFontStack(ui)
  if (fontStack) rules.push(`${CHROME_TEXT_SELECTOR} { font-family: ${fontStack}; }`)

  const lightDecls = tokenDeclarations(ui.light)
  if (lightDecls.length > 0) rules.push(`${light} { ${lightDecls.join(" ")} }`)
  const darkDecls = tokenDeclarations(ui.dark)
  if (darkDecls.length > 0) rules.push(`${dark} { ${darkDecls.join(" ")} }`)

  return rules.join("\n")
}

/** The layout a reader UI resolves to, with every unset field defaulted. */
export function resolveReaderUiLayout(
  layout: ReaderUiLayout | null | undefined,
): Required<ReaderUiLayout> {
  return { ...DEFAULT_READER_LAYOUT, ...(layout ?? {}) }
}

/** True when the reader UI says anything at all (an empty object ships nothing). */
export function hasReaderUiCustomization(ui: ReaderUi | null | undefined): boolean {
  if (!ui) return false
  return (
    (ui.layout !== undefined && Object.keys(ui.layout).length > 0) ||
    (ui.light !== undefined && Object.keys(ui.light).length > 0) ||
    (ui.dark !== undefined && Object.keys(ui.dark).length > 0) ||
    ui.radius !== undefined ||
    (ui.font !== undefined && ui.font !== "default") ||
    ui.google_font !== undefined ||
    ui.text_size !== undefined ||
    ui.icon_size !== undefined ||
    (ui.toolbar_order?.length ?? 0) > 0 ||
    (ui.features?.hidden?.length ?? 0) > 0 ||
    (ui.features?.locked?.length ?? 0) > 0
  )
}
