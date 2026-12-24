import type { ReactNode } from "react"

/** English for the tests: the macros are compiled away in the app, and the root test run doesn't compile them. */
const fill = (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((text, part, index) => text + part + (index < values.length ? String(values[index]) : ""), "")
const say = (first: TemplateStringsArray | { message: string }, ...values: unknown[]) => ("message" in first ? first.message : fill(first, ...values))
const count = (value: number, { one, other }: { one: string; other: string }) => (value === 1 ? one : other).replace("#", String(value))
const lingui = { t: say, i18n: { locale: "en", date: () => "10:00", number: String, _: (descriptor: { id: string }) => descriptor.id } }

export const coreMacro = { msg: (strings: TemplateStringsArray, ...values: unknown[]) => ({ id: fill(strings, ...values) }), plural: count }
export const reactMacro = {
  useLingui: () => lingui,
  Trans: ({ children }: { children: ReactNode }) => <>{children}</>,
  Plural: ({ value, one, other }: { value: number; one: string; other: string }) => <>{count(value, { one, other })}</>,
}
