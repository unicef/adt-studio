// Summarize run-matched.sh output: per (kind, mode, side) wall/cpu/rss stats. No interpretation.
// wallMs excludes process startup/import/fixture copy; cpu/rss are the node process only (no Chromium child).
// External /usr/bin/time -l figures live in each run's .err file and are NOT summarized here.
import fs from "node:fs"; import path from "node:path"
const dir = process.argv[2]; const groups = {}
for (const f of fs.readdirSync(dir).filter((f) => /^(cold|warm)-.*\.json$/.test(f))) {
  const [kind, mode, side] = f.split("-"); const d = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))
  for (const r of d.results) { if (kind === "warm" && r.iteration === 1) continue // warm: drop first in-process iteration
    if (!r.status.ok) throw new Error(`failed run ${f}`); (groups[`${kind}/${mode}/${side}`] ??= []).push(r) }
}
const stat = (xs) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1
  return { n: s.length, min: s[0], median: s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2, max: s[s.length - 1] } }
const out = {}
for (const [k, rs] of Object.entries(groups)) out[k] = { wallMs: stat(rs.map((r) => r.wallMs)), cpuUserMs: stat(rs.map((r) => r.cpuUserMs)), maxRssMiB: stat(rs.map((r) => r.maxRssMiB)), htmlCount: [...new Set(rs.map((r) => r.htmlCount))] }
console.log(JSON.stringify(out, null, 1))
