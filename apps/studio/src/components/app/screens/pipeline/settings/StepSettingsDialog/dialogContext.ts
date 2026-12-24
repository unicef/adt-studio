import { createContext, useContext, useEffect, useRef, type ReactNode } from "react"

/** What the header shows one level down (the options level derives its own). */
export interface LevelHeading {
  title: ReactNode
  subtitle?: ReactNode
}

/** "Restore defaults" for the level on screen. `null` disables the button. */
export interface RestoreAction {
  /** One plain sentence for the confirm step: what goes back to the default. */
  description: ReactNode
  run: () => Promise<void> | void
}

export interface SettingsDialogApi {
  label: string
  slug: string
  /** Stage colour (hex). */
  hex: string
  /** The step's name, translated ("Extract"). */
  stepName: string
  /** The level on screen: the options tab, or the key of a level one down. */
  tab: string
  /** The options tab of this step, or null when the step opens straight on its instruction. */
  optionsTab: string | null
  /** The window has the "Main choices" tab: the options level leaves out the settings shown there. */
  hasChoices: boolean
  /** The layout picked on "Main choices" and not saved yet: Storyboard's own settings of a layout are for this one. */
  unsavedLayout: string | null
  setUnsavedLayout: (layout: string | null) => void
  /** Go one level down. */
  open: (tab: string) => void
  /** Back to the options level. */
  back: () => void
  setHeading: (heading: LevelHeading | null) => void
  setRestore: (owner: string, action: RestoreAction | null) => void
}

export const SettingsDialogContext = createContext<SettingsDialogApi | null>(null)

/** The dialog this content sits in, or null outside the settings dialog (book settings hub, tests). */
export function useSettingsDialog(): SettingsDialogApi | null {
  return useContext(SettingsDialogContext)
}

/** True when the level on screen is one level down (the header shows a back button). */
export function isSubLevel(api: Pick<SettingsDialogApi, "tab" | "optionsTab">): boolean {
  return api.optionsTab != null && api.tab !== api.optionsTab
}

/**
 * Sets the header title and subtitle while this level is on screen. Call it from the
 * content of a level one down; the options level needs nothing.
 */
export function useLevelHeading(title: ReactNode, subtitle?: ReactNode) {
  const api = useSettingsDialog()
  const setHeading = api?.setHeading
  // Text nodes are new objects each render; the strings inside them are what change.
  const key = `${textOf(title)}|${textOf(subtitle)}`
  const latest = useRef<LevelHeading>({ title, subtitle })
  latest.current = { title, subtitle }
  const present = title != null && title !== false
  useEffect(() => {
    if (!setHeading) return
    setHeading(present ? latest.current : null)
  }, [setHeading, key, present])
  useEffect(() => {
    if (!setHeading) return
    return () => setHeading(null)
  }, [setHeading])
}

/**
 * Offers "Restore defaults" in the footer while the calling level is on screen.
 * Pass null when there is nothing to restore; the button then stays, disabled.
 */
export function useRestoreDefaults(owner: string, action: RestoreAction | null) {
  const api = useSettingsDialog()
  const setRestore = api?.setRestore
  const latest = useRef(action)
  latest.current = action
  const present = action != null
  useEffect(() => {
    if (!setRestore) return
    setRestore(
      owner,
      present && latest.current
        ? { description: latest.current.description, run: () => latest.current?.run() }
        : null,
    )
  }, [setRestore, owner, present])
  useEffect(() => {
    if (!setRestore) return
    return () => setRestore(owner, null)
  }, [setRestore, owner])
}

function textOf(node: unknown, depth = 0): string {
  if (depth > 6 || node == null || typeof node === "boolean") return ""
  if (typeof node === "string" || typeof node === "number") return String(node)
  if (Array.isArray(node)) return node.map((child) => textOf(child, depth + 1)).join("")
  if (typeof node === "object" && "props" in node) {
    // Lingui <Trans> carries its text as id + values; plain elements as children.
    const props = (node as { props?: { children?: unknown; id?: unknown; values?: Record<string, unknown> } }).props
    const values = props?.values
      ? Object.values(props.values).map((value) => textOf(value, depth + 1)).join("|")
      : ""
    return `${typeof props?.id === "string" ? props.id : ""}${values}${textOf(props?.children, depth + 1)}`
  }
  return ""
}
