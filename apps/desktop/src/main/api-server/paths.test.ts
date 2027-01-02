import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
const host = vi.hoisted(() => ({ packaged: false, root: "", data: "" }))
vi.mock("electron", () => ({ app: { get isPackaged() { return host.packaged }, getAppPath: () => path.join(host.root, "apps", "desktop"), getPath: () => host.data } }))
import { resolvePaths } from "./paths"
let root: string
const original = Object.getOwnPropertyDescriptor(process, "resourcesPath")
afterEach(() => {
  if (original) Object.defineProperty(process, "resourcesPath", original)
  else Reflect.deleteProperty(process, "resourcesPath")
  if (root) fs.rmSync(root, { recursive: true, force: true })
})
it.each([false, true])("desktop uses unpacked asset directory (packaged=%s)", packaged => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "adt-desktop-paths-"))
  host.root = root; host.data = path.join(root, "user"); host.packaged = packaged
  Object.defineProperty(process, "resourcesPath", { value: root, configurable: true })
  const paths = resolvePaths()
  expect(paths.webAssetsDir).toBe(path.join(root, "assets", "adt"))
  expect(paths).not.toHaveProperty("adtResourcesZip")
  expect(paths.serverPath).toBe(packaged ? path.join(root, "api", "api-server.mjs") : path.join(root, "apps", "api", "dist-electron", "api-server.mjs"))
})
