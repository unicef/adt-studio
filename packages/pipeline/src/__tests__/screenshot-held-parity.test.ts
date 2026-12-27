import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import * as tailwind from "../tailwind.js"
import { buildScreenshotHtml } from "../screenshot-html.js"
import { createReviewApplicationContext, defaultReviewResourceSource, readStoryboardReviewDescriptor, prepareStoryboardReviewResources, releasePreparedReviewResources, type PreparedReviewResources } from "../storyboard-review-resources.js"
const roots: string[] = []
const handles: PreparedReviewResources[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const handle of handles.splice(0)) releasePreparedReviewResources(handle)
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})
it.each([false, true].flatMap(source => [false, true].map(map => ({ source, map }))))("actual screenshot assembly preserves live pre-shell HTML compilation (source=$source map=$map)", async ({ source, map }) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "adt-screenshot-parity-")))
  roots.push(root)
  const assets = path.join(root, "assets", "adt")
  fs.mkdirSync(assets, { recursive: true })
  fs.writeFileSync(path.join(assets, "base.bundle.min.js"), 'const classes = "text-blue-500"')
  if (map) fs.writeFileSync(path.join(assets, "base.bundle.min.js.map"), JSON.stringify({ sourcesContent: ['<p class="p-[173px]">map</p>'] }))
  if (source) {
    const dir = path.join(root, "apps", "adt-runtime", "src")
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, "runtime.tsx"), 'const classes = "text-red-500"')
  }
  const input = defaultReviewResourceSource(assets)
  const applicationContext = await createReviewApplicationContext({ webAssetsDir: assets, source: input })
  const descriptor = readStoryboardReviewDescriptor(input, { maxFiles: 5000, maxBytes: 128 * 1024 * 1024 }, applicationContext)
  const held = await prepareStoryboardReviewResources(input, descriptor, { contentStagingDir: path.join(root, "book", ".cache", "review"), applicationContext })
  handles.push(held)
  const options = {
    sectionHtml: '<section role="article" style="letter-spacing:var(--tracking-widest)"><h2 class="text-blue-500 mt-[31px]">Title</h2><p>Complete [[blank:item-1:answer]]</p><img src="/api/books/book/images/one"></section>',
    label: "book", images: new Map([["one", { base64: "YWJj" }]]), webAssetsDir: assets,
    contentClassName: "p-[197px]", typographyCss: ":root { --tracking-widest: 0.1em; }",
  }
  const liveBuild = vi.spyOn(tailwind, "buildPreviewTailwindCss")
  const heldBuild = vi.spyOn(Object.getPrototypeOf(held.resources), "buildTailwindCss")
  const live = await buildScreenshotHtml(options)
  const captured = await buildScreenshotHtml({ ...options, screenshotResources: held.resources })
  expect(liveBuild).toHaveBeenCalledTimes(1)
  expect(heldBuild).toHaveBeenCalledExactlyOnceWith(liveBuild.mock.calls[0][0], options.typographyCss)
  expect(liveBuild.mock.calls[0][0]).toContain('src="data:image/jpeg;base64,YWJj"')
  expect(liveBuild.mock.calls[0][0]).not.toContain('role="article"')
  expect(liveBuild.mock.calls[0][0]).not.toContain('id="content"')
  // Test-mode live optimization matches held optimize:false; production differs.
  expect(captured).toBe(live)
  expect(captured).toContain("margin-top: 31px")
  expect(live).toContain("margin-top: 31px")
  expect(captured).toContain('id="content" class="p-[197px]"')
  expect(captured).not.toContain("197px;")
  expect(captured).toContain('letter-spacing:var(--tracking-widest)')
  expect(captured.includes(".text-red-500")).toBe(source)
  // Live discovers map candidates implicitly; held declares the map explicitly.
  expect(live.includes("173px")).toBe(map)
  expect(captured.includes("173px")).toBe(map)
  releasePreparedReviewResources(held)
  await expect(buildScreenshotHtml({ ...options, screenshotResources: held.resources })).rejects.toMatchObject({ code: "SCREENSHOT_RESOURCES_NOT_FROZEN" })
})
