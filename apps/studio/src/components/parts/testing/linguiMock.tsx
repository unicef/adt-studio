import type { ReactNode } from "react"

/** English text for the split & merge tests, with values and plurals filled in: the macros are not compiled under vitest. */
const text = (parts: TemplateStringsArray, ...values: unknown[]) =>
  parts.reduce((all, part, index) => all + part + (index < values.length ? String(values[index]) : ""), "")

const i18n = {
  locale: "en",
  _: (id: string | { message?: string; id?: string }) => (typeof id === "string" ? id : (id.message ?? id.id ?? "")),
}

export const linguiMock = {
  Trans: ({ children }: { children?: ReactNode }) => <>{children}</>,
  Plural: ({ value, one, other, _0 }: { value: number; one: string; other: string; _0?: string }) => (
    <>{(value === 0 && _0 !== undefined ? _0 : value === 1 ? one : other).replace("#", String(value))}</>
  ),
  useLingui: () => ({ t: text, i18n }),
}

export const linguiCoreMock = { msg: (parts: TemplateStringsArray, ...values: unknown[]) => ({ message: text(parts, ...values) }) }
