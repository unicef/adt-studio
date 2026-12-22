import { useCallback, useEffect, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import type { ReaderSourceCompileError, ReaderUi } from "@adt/types"
import { api, BASE_URL } from "@/api/client"
import { readerSourceKey, readerSourcePrefix, retryUnlessUnavailable } from "../lib/reader-source"

const READER_UI_MESSAGE = "adt-studio/reader-ui"
const READER_UI_READY = "adt-runtime/reader-ui-ready"
const RUNTIME_ERROR_MESSAGE = "adt-runtime/error"

export interface ReaderPreview {
  src: string | null
  loading: boolean
  compiling: boolean
  compileErrors: ReaderSourceCompileError[]
  crash: string | null
  iframeRef: React.RefObject<HTMLIFrameElement | null>
  onLoad: () => void
  reload: () => void
}

export function useReaderPreview(bookLabel: string, draft: ReaderUi, colorMode: "light" | "dark"): ReaderPreview {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const draftRef = useRef(draft)
  const colorModeRef = useRef(colorMode)
  const compiledOnce = useRef(false)
  const [compiled, setCompiled] = useState(false)
  const [compiling, setCompiling] = useState(false)
  const [compileErrors, setCompileErrors] = useState<ReaderSourceCompileError[]>([])
  const [crash, setCrash] = useState<string | null>(null)
  const previewBase = `${BASE_URL}/books/${bookLabel}/adt-preview`

  const tree = useQuery({
    queryKey: [...readerSourceKey(bookLabel), "tree"],
    queryFn: () => api.readerSourceTree(readerSourcePrefix(bookLabel)),
    retry: retryUnlessUnavailable,
  })
  const pages = useQuery({
    queryKey: [...readerSourceKey(bookLabel), "preview-pages"],
    queryFn: async () => {
      const response = await fetch(`${previewBase}/content/pages.json`)
      return (await response.json()) as Array<{ href: string }>
    },
  })
  const signature = tree.data ? JSON.stringify(tree.data) : null

  useEffect(() => {
    if (signature === null) return
    const first = !compiledOnce.current
    let cancelled = false
    setCompiling(true)
    api
      .compileReaderSource(bookLabel)
      .then((result) => {
        if (cancelled) return
        setCompileErrors(result.errors)
        if (!result.ok) return
        setCrash(null)
        if (!first) iframeRef.current?.contentWindow?.location.reload()
      })
      .catch((err: unknown) => {
        if (!cancelled) setCompileErrors([{ path: "", line: 0, column: 0, message: err instanceof Error ? err.message : String(err) }])
      })
      .finally(() => {
        if (cancelled) return
        compiledOnce.current = true
        setCompiling(false)
        setCompiled(true)
      })
    return () => {
      cancelled = true
    }
  }, [bookLabel, signature])

  const send = useCallback(() => {
    iframeRef.current?.contentWindow?.postMessage({ type: READER_UI_MESSAGE, readerUi: draftRef.current, colorMode: colorModeRef.current }, "*")
  }, [])

  useEffect(() => {
    draftRef.current = draft
    colorModeRef.current = colorMode
    send()
  }, [draft, colorMode, send])

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return
      const data = event.data as { type?: unknown; message?: unknown } | null
      if (data?.type === READER_UI_READY) send()
      if (data?.type === RUNTIME_ERROR_MESSAGE) setCrash(String(data.message ?? ""))
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [send])

  const firstPage = pages.data?.[0]?.href
  return {
    src: compiled && firstPage ? `${previewBase}/${firstPage}` : null,
    loading: !compiled || pages.isPending,
    compiling,
    compileErrors,
    crash,
    iframeRef,
    onLoad: send,
    reload: () => iframeRef.current?.contentWindow?.location.reload(),
  }
}
