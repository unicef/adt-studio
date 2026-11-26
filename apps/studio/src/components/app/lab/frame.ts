import { failScenario, type FailSim } from "./failScenario"

const params = typeof window === "undefined" ? null : new URLSearchParams(window.location.search)

export const IN_LAB_FRAME = !!params?.has("lab-frame")

if (IN_LAB_FRAME && params) {
  const memory = new Map<string, string>([
    ["adt.lab.variants", params.get("lab-v") ?? "{}"],
    ["adt.theme", params.get("lab-theme") ?? "light"],
    ["adt:locale", params.get("lang") ?? "en"],
  ])
  try {
    const scenario = JSON.parse(params.get("lab-scenario") ?? "null") as { sim?: { kind?: string } | null } | null
    if (scenario?.sim?.kind === "slow-load" || scenario?.sim?.kind === "fault") memory.set("adt.lab.sim", JSON.stringify({ ...scenario.sim, startedAt: Date.now() }))
  } catch {
    memory.delete("adt.lab.sim")
  }
  // A `failsim` link: build its scenario before the first request, so the screen opens in that state
  // instead of drawing the real one first (F32). A partial failure gets its real page ids later.
  try {
    const failsim = (JSON.parse(params.get("lab-v") ?? "{}") as { failsim?: string }).failsim
    const [, root, book, segment] = window.location.pathname.split("/")
    if (failsim && failsim !== "real" && root === "pipeline" && book && !memory.has("adt.lab.sim")) {
      const slug = !segment || segment === "pages" ? "storyboard" : segment
      const scenario = failScenario(decodeURIComponent(book), slug, failsim as Exclude<FailSim, "real">, [])
      if (scenario) memory.set("adt.lab.sim", JSON.stringify(scenario))
    }
  } catch {
    // not a failsim link
  }
  const isolated = (key: string) => key.startsWith("adt.lab.") || key === "adt.theme" || key === "adt:locale"
  const real = window.localStorage
  const { getItem, setItem, removeItem } = Storage.prototype
  Storage.prototype.getItem = function (this: Storage, key: string) {
    if (this === real && isolated(key)) return memory.get(key) ?? null
    return getItem.call(this, key)
  }
  Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
    if (this === real && isolated(key)) {
      memory.set(key, String(value))
      return
    }
    setItem.call(this, key, value)
  }
  Storage.prototype.removeItem = function (this: Storage, key: string) {
    if (this === real && isolated(key)) {
      memory.delete(key)
      return
    }
    removeItem.call(this, key)
  }
  document.documentElement.classList.toggle("dark", memory.get("adt.theme") === "dark")
}
