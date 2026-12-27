import fs from "node:fs"
import path from "node:path"
import { defaultReviewResourceSource } from "../storyboard-review-resources.js"
export const ENTRY = ['@import "tailwindcss";', "@theme { --color-brand: #123456; }", ""].join("\n")
/**
 * A web assets directory laid out like the shipped one (`<root>/assets/adt`
 * beside `<root>/apps/adt-runtime/src`) with a book directory next to it.
 */
export function createWorkspace(root: string) {
  const webAssetsDir = path.join(root, "assets", "adt")
  const runtimeDir = path.join(root, "apps", "adt-runtime", "src")
  const bookDir = path.join(root, "books", "book")
  fs.mkdirSync(path.join(webAssetsDir, "fonts"), { recursive: true })
  fs.mkdirSync(path.join(runtimeDir, "ui"), { recursive: true })
  fs.mkdirSync(bookDir, { recursive: true })
  const files = {
    stylesheet: path.join(webAssetsDir, "tailwind_css.css"),
    bundle: path.join(webAssetsDir, "base.bundle.min.js"),
    runtime: path.join(runtimeDir, "ui", "chrome.tsx"),
    regularFont: path.join(webAssetsDir, "fonts", "Merriweather-VariableFont.woff2"),
    italicFont: path.join(webAssetsDir, "fonts", "Merriweather-Italic-VariableFont.woff2"),
    /** Never named by anything: only an implicit directory scan finds it. */
    stray: path.join(webAssetsDir, "notes.txt"),
  }
  fs.writeFileSync(files.stylesheet, ENTRY)
  fs.writeFileSync(files.bundle, 'const a = "underline";\n')
  fs.writeFileSync(files.runtime, 'export const Chrome = () => <nav className="italic" />\n')
  fs.writeFileSync(files.regularFont, Buffer.from("regular-font-v1"))
  fs.writeFileSync(files.italicFont, Buffer.from("italic-font-v1"))
  fs.writeFileSync(files.stray, "p-[137px] m-[91px]\n")
  const source = defaultReviewResourceSource(webAssetsDir)
  return { root, webAssetsDir, runtimeDir, bookDir, contentStagingDir: path.join(bookDir, ".cache", "screenshot-review"), files, source }
}
export type Workspace = ReturnType<typeof createWorkspace>
