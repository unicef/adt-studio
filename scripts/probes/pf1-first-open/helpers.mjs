/**
 * Separate-process helpers for the PF-1 semantics checks (synthetic copies only).
 *   node helpers.mjs hold <bookDir>             — hold the cross-process writer lease
 *                                                until stdin closes (prints "held").
 *   node helpers.mjs same-version-write <bookDir> <pageId>
 *                                              — external same-version rewrite of the
 *                                                selected web-rendering row, under the
 *                                                writer lease (an old/external writer).
 */
import path from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..")
const storage = await import(pathToFileURL(path.join(repo, "packages/storage/dist/index.js")).href)
const sqlite = createRequire(path.join(repo, "packages/storage/package.json"))("node-sqlite3-wasm")
const [command, bookDir, pageId] = process.argv.slice(2)

if (command === "hold") {
  await storage.withBookWriter(bookDir, () => new Promise((resolve) => {
    process.stdout.write("held\n")
    process.stdin.resume()
    process.stdin.on("end", resolve)
    process.stdin.on("close", resolve)
  }))
  process.stdout.write("released\n")
} else if (command === "same-version-write") {
  const label = path.basename(bookDir)
  const result = storage.withBookWriter(bookDir, () => {
    const db = new sqlite.Database(path.join(bookDir, `${label}.db`))
    try {
      const row = db.get("SELECT c.version AS version, d.data AS data FROM node_current c JOIN node_data d USING(node,item_id,version) WHERE c.node='web-rendering' AND c.item_id=?", [pageId])
      if (!row) throw new Error(`No current web-rendering row for ${pageId}`)
      const data = JSON.parse(row.data)
      data.sections[0].html = data.sections[0].html.replace("Synthetic words", "Externally rewritten words")
      const changes = db.run("UPDATE node_data SET data=? WHERE node='web-rendering' AND item_id=? AND version=?", [JSON.stringify(data), pageId, row.version]).changes
      return { version: row.version, changes }
    } finally { db.close() }
  })
  process.stdout.write(JSON.stringify(result) + "\n")
} else {
  throw new Error(`Unknown command ${command}`)
}
