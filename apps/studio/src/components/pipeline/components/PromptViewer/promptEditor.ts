import type { BeforeMount } from "@monaco-editor/react"

export const PROMPT_EDITOR_LANGUAGE = "adt-liquid"
export const PROMPT_EDITOR_THEME_LIGHT = "adt-studio-light"
export const PROMPT_EDITOR_THEME_DARK = "adt-studio-dark"

/** Light theme on a grey (muted) ground, for the settings dialog's instruction editor. */
export const PROMPT_EDITOR_THEME_LIGHT_MUTED = "adt-studio-light-muted"

export function promptEditorTheme(isDark: boolean, muted = false) {
  if (isDark) return PROMPT_EDITOR_THEME_DARK
  return muted ? PROMPT_EDITOR_THEME_LIGHT_MUTED : PROMPT_EDITOR_THEME_LIGHT
}

export const PROMPT_EDITOR_OPTIONS = {
  minimap: { enabled: false },
  wordWrap: "on",
  wrappingIndent: "same",
  fontSize: 12,
  lineHeight: 20,
  // eslint-disable-next-line lingui/no-unlocalized-strings -- Monaco font stack, not UI copy.
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
  scrollBeyondLastLine: false,
  automaticLayout: true,
  tabSize: 2,
  detectIndentation: false,
  renderLineHighlight: "line",
  renderWhitespace: "selection",
  stickyScroll: { enabled: false },
  overviewRulerBorder: false,
  hideCursorInOverviewRuler: true,
  padding: { top: 12, bottom: 12 },
  scrollbar: {
    alwaysConsumeMouseWheel: false,
    verticalScrollbarSize: 10,
    horizontalScrollbarSize: 10,
  },
} as const

export const configurePromptEditor: BeforeMount = (monaco) => {
  const hasLanguage = monaco.languages
    .getLanguages()
    .some((language: { id: string }) => language.id === PROMPT_EDITOR_LANGUAGE)

  if (!hasLanguage) {
    monaco.languages.register({ id: PROMPT_EDITOR_LANGUAGE })
  }

  monaco.languages.setMonarchTokensProvider(PROMPT_EDITOR_LANGUAGE, {
    tokenizer: {
      root: [
        [/\{#[\s\S]*?#\}/, "comment"],
        [/\{%[\s\S]*?%\}/, "keyword"],
        [/\{\{[\s\S]*?\}\}/, "variable"],
        [/"[^"]*"/, "string"],
        [/'[^']*'/, "string"],
        [/\b(true|false|null|nil|and|or|not|in|contains)\b/, "operator"],
        [/\b(if|else|elsif|endif|case|when|for|endfor|assign|capture|endcapture|include|render)\b/, "keyword"],
      ],
    },
  })

  monaco.languages.setLanguageConfiguration(PROMPT_EDITOR_LANGUAGE, {
    brackets: [
      ["{{", "}}"],
      ["{%", "%}"],
      ["{#", "#}"],
      ["(", ")"],
      ["[", "]"],
    ],
    autoClosingPairs: [
      { open: "{{", close: "}}" },
      { open: "{%", close: "%}" },
      { open: "{#", close: "#}" },
      { open: "\"", close: "\"" },
      { open: "'", close: "'" },
      { open: "(", close: ")" },
      { open: "[", close: "]" },
    ],
    surroundingPairs: [
      { open: "\"", close: "\"" },
      { open: "'", close: "'" },
      { open: "(", close: ")" },
      { open: "[", close: "]" },
    ],
  })

  monaco.editor.defineTheme(PROMPT_EDITOR_THEME_LIGHT, {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "64748b", fontStyle: "italic" },
      { token: "keyword", foreground: "7c3aed" },
      { token: "operator", foreground: "0f766e" },
      { token: "string", foreground: "b45309" },
      { token: "variable", foreground: "2563eb" },
    ],
    colors: {
      "editor.background": "#ffffff",
      "editor.foreground": "#111827",
      "editor.lineHighlightBackground": "#f8fafc",
      "editor.selectionBackground": "#ccfbf1",
      "editor.inactiveSelectionBackground": "#e2e8f0",
      "editorCursor.foreground": "#0f766e",
      "editorLineNumber.foreground": "#94a3b8",
      "editorLineNumber.activeForeground": "#0f766e",
      "editorGutter.background": "#ffffff",
      "editorIndentGuide.background1": "#e5e7eb",
      "editorIndentGuide.activeBackground1": "#cbd5e1",
      "scrollbarSlider.background": "#cbd5e166",
      "scrollbarSlider.hoverBackground": "#94a3b880",
      "scrollbarSlider.activeBackground": "#64748b99",
    },
  })

  const MUTED = "#f5f5f5"
  monaco.editor.defineTheme(PROMPT_EDITOR_THEME_LIGHT_MUTED, {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "64748b", fontStyle: "italic" },
      { token: "keyword", foreground: "7c3aed" },
      { token: "operator", foreground: "0f766e" },
      { token: "string", foreground: "b45309" },
      { token: "variable", foreground: "2563eb" },
    ],
    colors: {
      "editor.background": MUTED,
      "editor.foreground": "#111827",
      "editor.lineHighlightBackground": "#ededed",
      "editor.selectionBackground": "#ccfbf1",
      "editor.inactiveSelectionBackground": "#e2e8f0",
      "editorCursor.foreground": "#0f766e",
      "editorLineNumber.foreground": "#94a3b8",
      "editorLineNumber.activeForeground": "#0f766e",
      "editorGutter.background": MUTED,
      "editorIndentGuide.background1": "#e5e7eb",
      "editorIndentGuide.activeBackground1": "#cbd5e1",
      "scrollbarSlider.background": "#cbd5e166",
      "scrollbarSlider.hoverBackground": "#94a3b880",
      "scrollbarSlider.activeBackground": "#64748b99",
    },
  })

  monaco.editor.defineTheme(PROMPT_EDITOR_THEME_DARK, {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "94a3b8", fontStyle: "italic" },
      { token: "keyword", foreground: "c4b5fd" },
      { token: "operator", foreground: "5eead4" },
      { token: "string", foreground: "fcd34d" },
      { token: "variable", foreground: "93c5fd" },
    ],
    colors: {
      "editor.background": "#1e293b",
      "editor.foreground": "#e2e8f0",
      "editor.lineHighlightBackground": "#293548",
      "editor.selectionBackground": "#134e4a",
      "editor.inactiveSelectionBackground": "#334155",
      "editorCursor.foreground": "#5eead4",
      "editorLineNumber.foreground": "#64748b",
      "editorLineNumber.activeForeground": "#5eead4",
      "editorGutter.background": "#1e293b",
      "editorIndentGuide.background1": "#334155",
      "editorIndentGuide.activeBackground1": "#475569",
      "scrollbarSlider.background": "#47556966",
      "scrollbarSlider.hoverBackground": "#64748b80",
      "scrollbarSlider.activeBackground": "#94a3b899",
    },
  })
}
