import { useLingui } from "@lingui/react/macro"
import type { FriendlyError } from "@/hooks/use-archive-error"
import { formatBytes } from "@/lib/utils"
import { buildUnreadableRepairPrompt, canRepairByEditing } from "./ImportProject/repair-prompt"

/** One state of choosing an archive. "server": ADT Studio failed, so the same file can be tried again. */
export type ArchiveViewState = "idle" | "drag" | "reject" | "reading" | "server" | "unreadable" | "not-recognized" | "error"

export interface ArchiveView {
  state: ArchiveViewState
  title: string
  message: string
  /** The server's own words, for the states that show them. */
  rawError: string | null
  /** For a broken ADT export that editing its files can fix. */
  repairRequest: string | null
}

/** What the drop area says. Drag feedback wins over everything else, so dropping a new file over an error reads the
 * same as over an empty area. */
export function useArchiveView({ overlay, reading, file, error, rawError }: {
  overlay: "idle" | "dragging" | "error" | null | undefined
  reading: boolean
  file: File | null
  error: FriendlyError | null
  rawError: string | null
}): ArchiveView {
  const { t } = useLingui()
  const view = (state: ArchiveViewState, title: string, message: string, more?: Partial<ArchiveView>): ArchiveView => (
    { state, title, message, rawError: null, repairRequest: null, ...more }
  )

  if (overlay === "dragging") return view("drag", t`Release to read the archive`, t`One ZIP, up to 1 GiB`)
  if (overlay === "error") return view("reject", t`Only ZIP files can be imported`, t`Drop a .zip exported from ADT Studio.`)
  if (reading && file) return view("reading", t`Reading the archive`, `${file.name} · ${formatBytes(file.size)}`)
  if (error && file) {
    if (error.kind === "server") return view("server", error.title, error.hint, { rawError })
    if (error.kind === "adt-unreadable") {
      return view(
        "unreadable",
        t`This ADT export can’t be read`,
        t`ADT Studio recognized ${file.name} as an ADT export, but one of its files is broken.`,
        { rawError, repairRequest: rawError && canRepairByEditing(rawError) ? buildUnreadableRepairPrompt(file.name, rawError) : null },
      )
    }
    if (error.kind === "not-recognized") {
      return view(
        "not-recognized",
        t`ADT Studio can’t import this ZIP`,
        t`${file.name} doesn’t match any of the archive types below. Choose a ZIP that was exported from ADT Studio.`,
        { rawError },
      )
    }
    return view("error", error.title, error.hint, { rawError })
  }
  return view("idle", t`Drop a ZIP archive here`, t`Drag it anywhere in this window, or browse your files.`)
}
