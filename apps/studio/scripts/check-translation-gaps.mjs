// Run after a failed strict compile. Only genuine gaps can be auto-translated.
import { readFileSync } from "node:fs"
import { basename } from "node:path"
import { formatter } from "@lingui/format-po"

const po = formatter()
let missing = 0
for (const file of process.argv.slice(2)) {
  const locale = basename(file, ".po")
  if (locale === "en") continue
  // Lingui 6.4 can parse an empty "#~ msgstr" as an active translation.
  const active = readFileSync(file, "utf8").replace(/^#~.*$/gm, "")
  const entries = Object.values(po.parse(active))
  const count = entries.filter(entry => !entry.obsolete && !entry.translation).length
  if (count) {
    console.log(`::warning file=${file}::${locale} is missing ${count} translation(s)`)
    missing += count
  }
}

if (!missing) {
  console.error("No missing active translations. See the Lingui compilation error above.")
  process.exitCode = 1
}
