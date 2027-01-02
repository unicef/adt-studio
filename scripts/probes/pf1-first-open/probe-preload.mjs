/**
 * Harness-only probe, loaded with `node --import` into the API process the
 * harness spawns. Production source is not modified. Communicates over the
 * child-process IPC channel only.
 *
 * Collected per window (between `mark` and `read`):
 *  - server-side request duration from Node's own http diagnostics channels
 *    (request.start → response.finish); this includes Hono routing/serialization,
 *    so it is "server time to finish the response", not pure handler time;
 *  - event-loop delay histogram (monitorEventLoopDelay, 1 ms resolution);
 *  - process CPU user/system deltas; resourceUsage fsRead/fsWrite deltas
 *    (block I/O counters: on macOS page-cache hits are not counted, so these are
 *    NOT logical read counts);
 *  - RSS / heap now, maxRSS so far, and optionally retained heap after a forced GC
 *    (requires --expose-gc, set by the harness).
 * Unavailable without production instrumentation: SQL statement counts, per-row
 * logical reads, Storyboard model build counts, time split by service function.
 */
import dc from "node:diagnostics_channel"
import { monitorEventLoopDelay, performance } from "node:perf_hooks"

if (typeof process.send === "function") {
  const eld = monitorEventLoopDelay({ resolution: 1 })
  eld.enable()
  let requests = []
  const open = new WeakMap()
  dc.subscribe("http.server.request.start", ({ request }) => open.set(request, performance.now()))
  dc.subscribe("http.server.response.finish", ({ request, response }) => {
    const start = open.get(request)
    if (start !== undefined) requests.push({ method: request.method, url: request.url, status: response.statusCode, serverMs: performance.now() - start })
  })
  let base
  const snapshot = () => ({ t: performance.now(), cpu: process.cpuUsage(), ru: process.resourceUsage() })
  const mark = () => { eld.reset(); requests = []; base = snapshot() }
  mark()
  const ns = (v) => (Number.isFinite(v) ? v / 1e6 : null)
  process.on("message", (message) => {
    if (!message || typeof message !== "object" || !String(message.type).startsWith("probe:")) return
    if (message.type === "probe:mark") { mark(); process.send({ type: "probe:marked", id: message.id }); return }
    if (message.type === "probe:read") {
      const now = snapshot()
      let retainedHeapBytes = null
      if (message.gc && typeof globalThis.gc === "function") { globalThis.gc(); retainedHeapBytes = process.memoryUsage().heapUsed }
      const mem = process.memoryUsage()
      process.send({
        type: "probe:stats", id: message.id,
        stats: {
          windowMs: now.t - base.t,
          requests,
          eventLoopDelayMs: { max: ns(eld.max), p99: ns(eld.percentile(99)), mean: ns(eld.mean), count: eld.count },
          cpuMs: { user: (now.cpu.user - base.cpu.user) / 1000, system: (now.cpu.system - base.cpu.system) / 1000 },
          fsBlockIo: { read: now.ru.fsRead - base.ru.fsRead, write: now.ru.fsWrite - base.ru.fsWrite },
          memory: { rss: mem.rss, heapUsed: mem.heapUsed, external: mem.external, arrayBuffers: mem.arrayBuffers, maxRssBytes: now.ru.maxRSS * 1024, retainedHeapBytes },
        },
      })
    }
  })
  // Do not keep the API alive on our account; the server's listener does that.
  process.channel?.unref?.()
}
