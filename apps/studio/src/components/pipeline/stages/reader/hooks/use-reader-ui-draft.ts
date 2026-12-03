import { useCallback, useMemo, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  ReaderUiConfig,
  resolveReaderUiLayout,
  type ReaderColorToken,
  type ReaderCustomizableSetting,
  type ReaderFont,
  type ReaderHideableFeature,
  type ReaderSizeValue,
  type ReaderToolbarItem,
  type ReaderUi,
  type ReaderUiLayout,
} from "@adt/types"
import { api } from "@/api/client"
import { readerSourceKey, readerSourcePrefix } from "../lib/reader-source"
import { normalizeReaderUi, sameReaderUi } from "../lib/normalize"

const READER_UI_PATH = "reader-ui.json"

export type ReaderColorMode = "light" | "dark"

function withItem<T>(list: T[] | undefined, item: T, present: boolean): T[] {
  const rest = (list ?? []).filter((entry) => entry !== item)
  return present ? [...rest, item] : rest
}

function parseReaderUi(content: string | undefined): { value: ReaderUi; invalid: boolean } {
  if (content === undefined) return { value: {}, invalid: false }
  try {
    const parsed = ReaderUiConfig.safeParse(JSON.parse(content))
    return parsed.success ? { value: parsed.data, invalid: false } : { value: {}, invalid: true }
  } catch {
    return { value: {}, invalid: true }
  }
}

export interface ReaderUiDraft {
  isLoading: boolean
  value: ReaderUi
  layout: Required<ReaderUiLayout>
  dirty: boolean
  invalidSaved: boolean
  savedAt: number
  isSaving: boolean
  saveError: string | null
  replace: (next: ReaderUi) => void
  setLayout: <K extends keyof ReaderUiLayout>(key: K, value: Required<ReaderUiLayout>[K]) => void
  patchLayout: (patch: ReaderUiLayout) => void
  setColor: (mode: ReaderColorMode, token: ReaderColorToken, value: string | undefined) => void
  setRadius: (radius: number | undefined) => void
  setFont: (font: ReaderFont) => void
  setGoogleFont: (family: string | undefined) => void
  setTextSize: (size: ReaderSizeValue) => void
  setIconSize: (size: ReaderSizeValue) => void
  setToolbarOrder: (order: ReaderToolbarItem[]) => void
  setFeatureHidden: (feature: ReaderHideableFeature, hidden: boolean) => void
  setSettingLocked: (setting: ReaderCustomizableSetting, locked: boolean) => void
  resetToDefaults: () => void
  discard: () => void
  save: () => void
  saveAndStay: () => Promise<void>
}

export function useReaderUiDraft(bookLabel: string): ReaderUiDraft {
  const queryClient = useQueryClient()
  const prefix = readerSourcePrefix(bookLabel)
  const key = readerSourceKey(bookLabel)
  const file = useQuery({
    queryKey: [...key, "file", READER_UI_PATH],
    queryFn: () => api.readerSourceFile(prefix, READER_UI_PATH),
  })
  const parsed = useMemo(() => parseReaderUi(file.data?.content), [file.data?.content])
  const saved = parsed.value
  const [draft, setDraft] = useState<ReaderUi | null>(null)
  const value = draft ?? saved
  const dirty = draft !== null && !sameReaderUi(draft, saved)

  const edit = useCallback(
    (fn: (current: ReaderUi) => ReaderUi) => setDraft((prev) => fn(prev ?? saved)),
    [saved],
  )

  const mutation = useMutation({
    mutationFn: (next: ReaderUi) =>
      api.saveReaderSource(prefix, {
        path: READER_UI_PATH,
        content: `${JSON.stringify(normalizeReaderUi(next), null, 2)}\n`,
        baseVersion: file.data?.headVersion ?? null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: key })
      setDraft(null)
    },
  })

  const patchLayout = useCallback(
    (patch: ReaderUiLayout) => edit((ui) => ({ ...ui, layout: { ...resolveReaderUiLayout(ui.layout), ...patch } })),
    [edit],
  )

  const setColor = useCallback<ReaderUiDraft["setColor"]>(
    (mode, token, next) =>
      edit((ui) => {
        const tokens = { ...(ui[mode] ?? {}) }
        if (next === undefined) delete tokens[token]
        else tokens[token] = next
        return { ...ui, [mode]: tokens }
      }),
    [edit],
  )

  return {
    isLoading: file.isPending,
    value,
    layout: resolveReaderUiLayout(value.layout),
    dirty,
    invalidSaved: parsed.invalid,
    savedAt: file.dataUpdatedAt,
    isSaving: mutation.isPending,
    saveError: mutation.error instanceof Error ? mutation.error.message : file.error instanceof Error ? file.error.message : null,
    replace: (next) => setDraft(next),
    setLayout: (layoutKey, next) => patchLayout({ [layoutKey]: next }),
    patchLayout,
    setColor,
    setRadius: (radius) => edit((ui) => ({ ...ui, radius })),
    setFont: (font) => edit((ui) => ({ ...ui, font })),
    setGoogleFont: (google_font) => edit((ui) => ({ ...ui, google_font, font: undefined })),
    setTextSize: (text_size) => edit((ui) => ({ ...ui, text_size })),
    setIconSize: (icon_size) => edit((ui) => ({ ...ui, icon_size })),
    setToolbarOrder: (toolbar_order) => edit((ui) => ({ ...ui, toolbar_order })),
    setFeatureHidden: (feature, hidden) =>
      edit((ui) => ({ ...ui, features: { ...ui.features, hidden: withItem(ui.features?.hidden, feature, hidden) } })),
    setSettingLocked: (setting, locked) =>
      edit((ui) => ({ ...ui, features: { ...ui.features, locked: withItem(ui.features?.locked, setting, locked) } })),
    resetToDefaults: () => setDraft({}),
    discard: () => setDraft(null),
    save: () => {
      if (draft) mutation.mutate(draft)
    },
    saveAndStay: async () => {
      if (draft) await mutation.mutateAsync(draft)
    },
  }
}
