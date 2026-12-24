/**
 * The origin the router builds its addresses on. The packaged desktop app is served from `app://adt.studio`, and the
 * router takes every address that isn't http(s) for an outside one: it refuses redirects and reloads the window on a
 * click. Its addresses are only paths, so any http origin does. `undefined`: the page's own.
 */
export function routerOrigin(pageOrigin: string = window.origin): string | undefined {
  return /^https?:/.test(pageOrigin) ? undefined : "http://localhost"
}
