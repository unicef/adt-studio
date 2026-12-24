// @vitest-environment jsdom
import { createMemoryHistory, createRootRoute, createRoute, createRouter, redirect } from "@tanstack/react-router"
import { afterEach, expect, it, vi } from "vitest"
import { routerOrigin } from "./router-origin"

afterEach(() => vi.unstubAllGlobals())

const appRouter = (path: string) => {
  const root = createRootRoute()
  const book = createRoute({
    getParentRoute: () => root,
    path: "/book",
    beforeLoad: () => {
      throw redirect({ to: "/pages", replace: true })
    },
  })
  const pages = createRoute({ getParentRoute: () => root, path: "/pages" })
  return createRouter({
    routeTree: root.addChildren([book, pages]),
    history: createMemoryHistory({ initialEntries: [path] }),
    origin: routerOrigin(),
    // As in main.tsx: the language goes in the address.
    rewrite: {
      output: ({ url }) => {
        url.searchParams.set("lang", "en")
        return url
      },
    },
  })
}

it("follows redirects and stays in the window in the packaged desktop app", async () => {
  vi.stubGlobal("origin", "app://adt.studio")
  const router = appRouter("/book")
  await router.load()
  expect(router.state.location.pathname).toBe("/pages")
  expect(router.state.matches.some((match) => match.status === "error")).toBe(false)
  expect(router.buildLocation({ to: "/pages" })).toMatchObject({ external: false, publicHref: "/pages?lang=en" })
})

it("leaves a web page's own origin alone", () => {
  expect(routerOrigin("http://localhost:5173")).toBeUndefined()
  expect(routerOrigin("https://adt.example")).toBeUndefined()
})
