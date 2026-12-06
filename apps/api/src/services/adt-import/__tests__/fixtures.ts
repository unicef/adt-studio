import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"

import { afterEach } from "vitest"
import { strToU8, unzipSync, zipSync } from "fflate"
import { adtTextFingerprint, renderQuizHtml } from "@adt/pipeline"
import { canonicalJson } from "@adt/types/fingerprint"

import { extractAdtBundleArchiveFiles, readAdtBundle } from "../bundle-reader.js"
import { assessAdtImportCompatibility } from "../compatibility.js"
import {
  seedImportedAdtProject,
  type ImportedAdtSeedResult,
} from "../seed/index.js"

/** Every suite here writes real books to disk; each registers its temp root
 * so one shared hook can clean up after every test. */
export const temporaryRoots: string[] = []

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

export function makeBooksDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  temporaryRoots.push(dir)
  return dir
}


/** Mirrors what `importAdtProject` does around the seeder: read the archive
 * once, then project it into the label the manifest asks for. */
export function seedFromArchive(
  zipBuffer: Buffer,
  booksDir: string,
  sourceFileName?: string,
  activityDecisions?: ReadonlyArray<{ sectionId: string; type: string | null }>,
): ImportedAdtSeedResult {
  const bundle = readAdtBundle(zipBuffer)
  const files = extractAdtBundleArchiveFiles(zipBuffer)
  return seedImportedAdtProject(bundle.manifest.book.label, booksDir, bundle, files, {
    sourceFileName,
    activityDecisions,
  })
}

export function assessArchive(zipBuffer: Buffer) {
  return assessAdtImportCompatibility(
    readAdtBundle(zipBuffer),
    extractAdtBundleArchiveFiles(zipBuffer),
  )
}


export const json = (value: unknown) => strToU8(JSON.stringify(value))
export const sha256 = (value: unknown) => createHash("sha256").update(canonicalJson(value)).digest("hex")
export const onePixelPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
)

export function makeBundle(): Buffer {
  const sourceTexts = {
    pg001_n001: "Old text",
    pg001_n002: "Deleted outside Studio",
    gl001: "Hyena",
    gl001_def: "An animal",
  }
  const files = {
    "manifest.json": json({
      formatVersion: 1,
      book: { label: "hyena-and-raven", title: "Hyena and Raven" },
      languages: { source: "en", output: ["en", "es"] },
      baselines: {
        glossary: 1,
        tocGeneration: 1,
        textCatalogTranslations: { es: 1 },
      },
      textCatalog: { version: 1, idFingerprint: sha256(Object.keys(sourceTexts)) },
      translatableText: { idFingerprint: sha256(Object.keys(sourceTexts)) },
    }),
    "assets/config.json": json({
      title: "Hyena and Raven",
      features: { readAloud: true, highlight: true },
    }),
    "assets/offline-preloader.js": strToU8(`(function () {
  var INLINE = {};
  var BASE_DIR = "";
})();
`),
    "assets/scorm.js": strToU8("void window.parent.API"),
    "assets/book-showcase.css": strToU8(".storybook-page { color: rebeccapurple; }"),
    "assets/book-showcase.js": strToU8("window.__bookShowcase = true"),
    "showcase-assets/paper.png": onePixelPng,
    "content/pages.json": json([{ section_id: "pg001_sec001", href: "index.html", page_number: 1 }]),
    "content/toc.json": json([{ section_id: "pg001_sec001", href: "index.html", title: "Story", chapter_id: "c1" }]),
    "content/i18n/en/texts.json": json(sourceTexts),
    "content/i18n/en/audios.json": json({ pg001_n001: "original.mp3" }),
    "content/i18n/en/audio/original.mp3": strToU8("original audio"),
    "content/i18n/en/timecode/timecode_output.json": json({
      pg001_n001: {
        timecodes: [null, { word_timestamps: [{ text: "Edited", start: 0, end: 0.4 }] }],
      },
    }),
    "content/i18n/es/texts.json": json({
      pg001_n001: "Texto anterior",
      pg001_n002: "Eliminado fuera de Studio",
      gl001: "Hiena",
      gl001_def: "Un animal",
    }),
    "content/i18n/en/glossary.json": json({
      Hyena: { word: "Hyena", definition: "An animal", variations: [], emoji: "", id: "gl001" },
    }),
    "content/i18n/es/glossary.json": json({
      Hiena: { word: "Hiena", definition: "Un animal", variations: [], emoji: "", id: "gl001" },
    }),
    "images/pg001_im001.png": onePixelPng,
    "index.html": strToU8(`<!doctype html><html><head>
      <link href="./assets/book-showcase.css" rel="stylesheet">
    </head><body>
      <main id="content">
        <section data-section-id="pg001_sec001" data-section-type="text_and_single_image">
          <p data-id="pg001_n001">Edited outside Studio</p>
          <p data-id="new-unstable-id">New text without a catalog id</p>
          <img data-id="pg001_im001" src="images/pg001_im001.png" alt="A raven">
        </section>
      </main>
      <script src="./assets/book-showcase.js"></script>
    </body></html>`),
  }
  return Buffer.from(zipSync(files))
}

export function makeBundleWithUnchangedHtmlCatalog(): Buffer {
  const files = unzipSync(makeBundle())
  files["content/i18n/en/texts.json"] = json({
    pg001_n001: "Edited outside Studio",
    "new-unstable-id": "New text without a catalog id",
    pg001_im001: "A raven",
    gl001: "Hyena",
    gl001_def: "An animal",
  })
  return Buffer.from(zipSync(files))
}

export function makeBundleWithTwoSectionsOnOnePage(): Buffer {
  const files = unzipSync(makeBundle())
  files["content/pages.json"] = json([
    { section_id: "pg001_sec001", href: "index.html", page_number: 1 },
    { section_id: "pg001_sec002", href: "pg001_sec002.html", page_number: 1 },
  ])
  files["pg001_sec002.html"] = strToU8(`<!doctype html><html><body>
    <main id="content">
      <section data-section-id="pg001_sec002" data-section-type="content">
        <p data-id="pg001_n003">Second section on the same page</p>
      </section>
    </main>
  </body></html>`)
  return Buffer.from(zipSync(files))
}

export function makeCurrentBundleWithCanonicalImageDescription(): Buffer {
  const files = unzipSync(makeBundleWithUnchangedHtmlCatalog())
  const sourceTexts = JSON.parse(new TextDecoder().decode(
    files["content/i18n/en/texts.json"],
  )) as Record<string, string>
  sourceTexts.pg001_im001 = "A detailed description stored in the text catalog"
  files["content/i18n/en/texts.json"] = json(sourceTexts)
  const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]))
  manifest.editingContract = {
    version: 1,
    pageOrder: [{ sectionId: "pg001_sec001", href: "index.html" }],
    pageDataIds: {
      "index.html": ["pg001_n001", "new-unstable-id", "pg001_im001"],
    },
  }
  manifest.frozen = {
    sourceTextsFingerprint: sha256(sourceTexts),
    pageHtmlFingerprints: {
      "index.html": createHash("sha256").update(files["index.html"]).digest("hex"),
    },
  }
  files["manifest.json"] = json(manifest)
  return Buffer.from(zipSync(files))
}

export function makeCurrentBundleWithLegacyQuizMarkup(): Buffer {
  const fingerprint = "0".repeat(64)
  return Buffer.from(zipSync({
    "manifest.json": json({
      formatVersion: 1,
      editingContract: {
        version: 1,
        pageOrder: [{ sectionId: "qz001", href: "index.html" }],
        pageDataIds: { "index.html": [] },
      },
      book: { label: "quiz-book", title: "Quiz Book" },
      languages: { source: "en", output: ["en"] },
      baselines: { glossary: null, tocGeneration: null, textCatalogTranslations: {} },
      textCatalog: { version: 1, idFingerprint: fingerprint },
      translatableText: { idFingerprint: fingerprint },
    }),
    "assets/config.json": json({ title: "Quiz Book", features: { activities: true } }),
    "content/pages.json": json([{ section_id: "qz001", href: "index.html" }]),
    "content/toc.json": json([]),
    "content/i18n/en/texts.json": json({ qz001_que: "Question" }),
    "index.html": strToU8(`<!doctype html><div id="content">
      <section data-id="qz001" data-section-type="activity_quiz">
        <p data-id="qz001_que">Question</p>
      </section>
    </div>`),
  }))
}

export function makeCurrentBundleWithExternallyAddedPage(): Buffer {
  const sourceTexts = {
    pg001_t001: "Original page",
    pg002_t001: "Page added outside Studio",
  }
  const pageOneHtml = `<!doctype html><html><body><main id="content">
    <section data-section-id="pg001_sec001" data-section-type="content">
      <p data-id="pg001_t001">Original page</p>
    </section>
  </main></body></html>`
  const pageTwoHtml = `<!doctype html><html><body><main id="content">
    <section data-section-id="pg002_sec001" data-section-type="content">
      <p data-id="pg002_t001">Page added outside Studio</p>
    </section>
  </main></body></html>`
  return Buffer.from(zipSync({
    "manifest.json": json({
      formatVersion: 1,
      editingContract: {
        version: 2,
        pageOrder: [
          { sectionId: "pg001_sec001", href: "index.html" },
          { sectionId: "pg002_sec001", href: "pg002_sec001.html" },
        ],
        pageDataIds: {
          "index.html": ["pg001_t001"],
          "pg002_sec001.html": ["pg002_t001"],
        },
        activities: [],
        nonActivities: [],
      },
      book: { label: "expanded-book", title: "Expanded Book" },
      languages: { source: "en", output: ["en"] },
      baselines: { glossary: null, tocGeneration: null, textCatalogTranslations: {} },
      textCatalog: { version: 1, idFingerprint: sha256(Object.keys(sourceTexts)) },
      translatableText: { idFingerprint: sha256(Object.keys(sourceTexts)) },
      frozen: {
        sourceTextsFingerprint: sha256(sourceTexts),
        // A new page deliberately has no frozen fingerprint: it did not exist
        // in the Studio export that the external editor started from.
        pageHtmlFingerprints: {
          "index.html": createHash("sha256").update(pageOneHtml).digest("hex"),
        },
      },
    }),
    "assets/config.json": json({
      title: "Expanded Book",
      languages: { available: ["en"], default: "en" },
      features: {},
    }),
    ".build-hash": strToU8("package-input-hash"),
    ".build-version": strToU8("package-version"),
    "content/pages.json": json([
      { section_id: "pg001_sec001", href: "index.html", page_number: 1 },
      { section_id: "pg002_sec001", href: "pg002_sec001.html", page_number: 2 },
    ]),
    "content/toc.json": json([]),
    "content/i18n/en/texts.json": json(sourceTexts),
    "index.html": strToU8(pageOneHtml),
    "pg002_sec001.html": strToU8(pageTwoHtml),
  }))
}

/** A fixed-layout export, mixing a positioned story page with the reflowable
 * pages Studio emits even in a fixed-layout book (a generated quiz, and an
 * activity page that keeps flowing markup). */
export function makeFixedLayoutBundle(): Buffer {
  const sourceTexts = {
    pg001_p000: "Ready for eruptions",
    pg002_p000: "Flowing activity copy",
    qz001_que: "Which rock is molten?",
    qz001_o0: "1) Granite",
    qz001_o0_exp: "Not quite.",
    qz001_o1: "2) Lava",
    qz001_o1_exp: "Correct!",
    qz001_o2: "3) Slate",
    qz001_o2_exp: "Try again.",
  }
  const segments = JSON.stringify([
    { text: "Ready for eruptions", style: { "font-family": "Chokle,serif", "font-size": "20px" } },
  ]).replaceAll("&", "&amp;").replaceAll('"', "&quot;")
  const storyPage = `<!doctype html><html><head>
    <meta name="viewport" content="width=1145, height=692" />
    <link href="./content/tailwind_output.css" rel="stylesheet">
  </head><body><main>
    <div id="content" data-fl-reference-width="1145" style="position:relative;width:1145px;height:692px;margin:0 auto;overflow:hidden">
  <img src="images/pg001_im001.png" alt="A volcano" data-id="pg001_im001" style="position:absolute;top:0px;left:0px;width:575px;height:692px">
  <p data-id="pg001_p000" data-segments="${segments}" data-adt-fit="1" style="position:absolute;top:597px;left:121px;line-height:20px;width:290px;height:20px;text-align:center">Ready for eruptions</p>
  <script src="./assets/auto-fit.js"></script>
</div>
  </main><script src="./assets/base.bundle.local.js"></script></body></html>`
  const reflowablePage = (
    sectionId: string,
    nodeId: string,
    text: string,
    sectionType = "activity_multiple_choice",
  ) => `<!doctype html><html><head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
  </head><body><main>
    <div id="content" class="container content mx-auto w-full min-h-screen px-8 py-8 opacity-0">
      <section data-section-id="${sectionId}" data-section-type="${sectionType}">
        <p data-id="${nodeId}">${text}</p>
      </section>
    </div>
  </main></body></html>`
  return Buffer.from(zipSync({
    "assets/config.json": json({
      title: "Volcanoes",
      bundleVersion: "1",
      languages: { available: ["en"], default: "en" },
      features: { activities: true },
      fixedLayout: true,
    }),
    "content/pages.json": json([
      { section_id: "pg001_sec001", href: "index.html", page_number: 1 },
      { section_id: "pg002_sec001", href: "pg002_sec001.html", page_number: 2 },
      { section_id: "qz001", href: "qz001.html" },
    ]),
    "content/toc.json": json([]),
    "content/i18n/en/texts.json": json(sourceTexts),
    "images/pg001_im001.png": onePixelPng,
    "index.html": strToU8(storyPage),
    "pg002_sec001.html": strToU8(
      reflowablePage("pg002_sec001", "pg002_p000", "Flowing activity copy"),
    ),
    "qz001.html": strToU8(
      `${reflowablePage("qz001", "qz001_que", "Which rock is molten?", "activity_quiz")}
       <script>window.correctAnswers = JSON.parse('{"qz001_o0":false,"qz001_o1":true,"qz001_o2":false}')</script>`,
    ),
  }))
}

/** The unchanged-catalog archive published with Easy Read and sign language:
 * an `_easy_read` companion text, a page-section video, a glossary-term video,
 * and a video pinned to a section this archive does not have. */
export function makeBundleWithEasyReadAndSignLanguage(): Buffer {
  const files = unzipSync(makeBundleWithUnchangedHtmlCatalog())
  files["assets/config.json"] = json({
    title: "Hyena and Raven",
    features: { readAloud: true, highlight: true, easyRead: true, signLanguage: true },
  })
  files["content/i18n/en/texts.json"] = json({
    pg001_n001: "Edited outside Studio",
    "new-unstable-id": "New text without a catalog id",
    pg001_im001: "A raven",
    gl001: "Hyena",
    gl001_def: "An animal",
    pg001_n001_easy_read: "Simple text",
  })
  files["content/i18n/es/texts.json"] = json({
    pg001_n001: "Texto anterior",
    pg001_n002: "Eliminado fuera de Studio",
    gl001: "Hiena",
    gl001_def: "Un animal",
    pg001_n001_easy_read: "Texto simple",
  })
  files["content/i18n/en/glossary.json"] = json({
    Hyena: {
      word: "Hyena",
      definition: "An animal",
      variations: [],
      emoji: "",
      id: "gl001",
      video: "content/i18n/en/video/sl_gl001.mp4",
    },
  })
  files["content/i18n/en/videos.json"] = json({
    pg001_sec001: "sl_pg001_sec001.mp4",
    pg002_sec001: "sl_pg002_sec001.mp4",
  })
  files["content/i18n/en/video/sl_pg001_sec001.mp4"] = strToU8("page video")
  files["content/i18n/en/video/sl_pg002_sec001.mp4"] = strToU8("orphan video")
  files["content/i18n/en/video/sl_gl001.mp4"] = strToU8("glossary video")
  return Buffer.from(zipSync(files))
}

/** Pins the archive's current source texts and page HTML as its export
 * baseline, then applies `edit` the way an external editor would afterwards. */
export function exportedThenEdited(
  archive: Buffer,
  edit: (files: Record<string, Uint8Array>) => void = () => {},
  options: { textFingerprints?: boolean; imageAltFingerprints?: boolean } = {},
): Buffer {
  const files = unzipSync(archive)
  const read = (filePath: string) => JSON.parse(new TextDecoder().decode(files[filePath]))
  const manifest = read("manifest.json")
  const pages = read("content/pages.json") as Array<{ href: string }>
  const languages = [...new Set<string>([manifest.languages.source, ...manifest.languages.output])]
  manifest.frozen = {
    sourceTextsFingerprint: sha256(read(`content/i18n/${manifest.languages.source}/texts.json`)),
    pageHtmlFingerprints: Object.fromEntries(pages.map((page) => [
      page.href,
      createHash("sha256").update(files[page.href]).digest("hex"),
    ])),
    ...(options.textFingerprints
      ? {
          textFingerprints: Object.fromEntries(languages
            .filter((language) => files[`content/i18n/${language}/texts.json`])
            .map((language) => [
              language,
              Object.fromEntries(Object.entries(read(`content/i18n/${language}/texts.json`) as Record<string, string>)
                .map(([id, text]) => [id, adtTextFingerprint(text)])),
            ])),
        }
      : {}),
    ...(options.imageAltFingerprints
      ? {
          imageAltFingerprints: Object.fromEntries(pages.flatMap((page) => [
            ...new TextDecoder().decode(files[page.href]).matchAll(/<img[^>]*data-id="([^"]+)"[^>]*alt="([^"]*)"/g),
          ].map((match) => [match[1], adtTextFingerprint(match[2])]))),
        }
      : {}),
  }
  files["manifest.json"] = json(manifest)
  edit(files)
  return Buffer.from(zipSync(files))
}

/** An unchanged export carrying the exporter's own speech text for one entry,
 * so Core TTS recovery can be told apart from the display-text fallback. */
export function makeBundleWithSpeechTexts(): Buffer {
  const files = unzipSync(makeBundleWithUnchangedHtmlCatalog())
  files["content/i18n/en/speech_texts.json"] = json({
    pg001_n001: "Edited outside Studio, spoken plainly",
  })
  return exportedThenEdited(Buffer.from(zipSync(files)))
}

/** An export whose narrated paragraph was then edited the way the shipped
 * guide describes: the HTML and `texts.json` together, leaving the prepared
 * speech and its audio untouched. The glossary term is not edited. */
export function makeBundleWithSpeechAfterGuideEdit(): Buffer {
  const files = unzipSync(makeBundleWithUnchangedHtmlCatalog())
  files["content/i18n/en/speech_texts.json"] = json({
    pg001_n001: "Edited outside Studio",
    gl001: "Hyena",
  })
  files["content/i18n/en/audios.json"] = json({
    pg001_n001: "original.mp3",
    gl001: "hyena.mp3",
  })
  files["content/i18n/en/audio/hyena.mp3"] = strToU8("hyena audio")
  return exportedThenEdited(Buffer.from(zipSync(files)), (edited) => {
    const decode = (filePath: string) => new TextDecoder().decode(edited[filePath])
    edited["index.html"] = strToU8(decode("index.html").replace("Edited outside Studio", "Rewritten after export"))
    const texts = JSON.parse(decode("content/i18n/en/texts.json"))
    texts.pg001_n001 = "Rewritten after export"
    edited["content/i18n/en/texts.json"] = json(texts)
  })
}

/** A current export (per-entry text baselines) whose glossary narration was
 * prepared from different words than it displays — like numbers or math —
 * and whose narrated paragraph was then edited in the HTML and `texts.json`. */
export function makeBundleWithBaselinedNarrationAfterEdit(): Buffer {
  const files = unzipSync(makeBundleWithUnchangedHtmlCatalog())
  files["content/i18n/en/speech_texts.json"] = json({
    pg001_n001: "Edited outside Studio",
    gl001: "the spotted hyena",
  })
  files["content/i18n/en/audios.json"] = json({
    pg001_n001: "original.mp3",
    gl001: "hyena.mp3",
  })
  files["content/i18n/en/audio/hyena.mp3"] = strToU8("hyena audio")
  files["content/i18n/en/timecode/timecode_output.json"] = json({
    pg001_n001: { timecodes: [null, { word_timestamps: [{ text: "Edited", start: 0, end: 0.4 }] }] },
    gl001: { timecodes: [null, { word_timestamps: [{ text: "hyena", start: 0, end: 0.5 }] }] },
  })
  return exportedThenEdited(Buffer.from(zipSync(files)), (edited) => {
    const decode = (filePath: string) => new TextDecoder().decode(edited[filePath])
    edited["index.html"] = strToU8(decode("index.html").replace("Edited outside Studio", "Rewritten after export"))
    const texts = JSON.parse(decode("content/i18n/en/texts.json"))
    texts.pg001_n001 = "Rewritten after export"
    edited["content/i18n/en/texts.json"] = json(texts)
  }, { textFingerprints: true })
}

/** The legacy archive whose narrated paragraph was edited outside Studio, plus
 * narration for a glossary term whose text is unchanged. */
export function makeBundleWithPartiallyStableNarration(): Buffer {
  const files = unzipSync(makeBundle())
  files["content/i18n/en/audios.json"] = json({
    pg001_n001: "original.mp3",
    gl001: "hyena.mp3",
  })
  files["content/i18n/en/audio/hyena.mp3"] = strToU8("hyena audio")
  return Buffer.from(zipSync(files))
}

/** Every text file in the archive with `from` rewritten to `to`, e.g. to give
 * the exported quiz the id it would have after an earlier one was deleted. */
export function renameInArchive(archive: Buffer, from: string, to: string): Buffer {
  const files = unzipSync(archive)
  const renamed: Record<string, Uint8Array> = {}
  for (const [filePath, bytes] of Object.entries(files)) {
    const textFile = /\.(?:html|json)$/.test(filePath)
    renamed[filePath.replaceAll(from, to)] = textFile
      ? strToU8(new TextDecoder().decode(bytes).replaceAll(from, to))
      : bytes
  }
  return Buffer.from(zipSync(renamed))
}

/** The fixed-layout export whose reflowable activity page is a fill-in-the-blank
 * with its standard grading key in the page's inline answer script. */
export function makeBundleWithFillInTheBlankAnswers(): Buffer {
  const files = unzipSync(makeFixedLayoutBundle())
  files["pg002_sec001.html"] = strToU8(`<!doctype html><html><head>
    <script type="text/javascript">window.correctAnswers = JSON.parse('{"item-1":"4","item-2":7}');</script>
  </head><body><main>
    <div id="content">
      <section data-section-id="pg002_sec001" data-section-type="activity_fill_in_the_blank">
        <p data-id="pg002_p000">2 + 2 = [[blank:item-1]] and 3 + 4 = [[blank:item-2]]</p>
      </section>
    </div>
  </main></body></html>`)
  const texts = JSON.parse(new TextDecoder().decode(files["content/i18n/en/texts.json"]))
  texts.pg002_p000 = "2 + 2 = [[blank:item-1]] and 3 + 4 = [[blank:item-2]]"
  files["content/i18n/en/texts.json"] = json(texts)
  return Buffer.from(zipSync(files))
}

/** A quiz design made only of CSS and classes on Studio's quiz markup, as the
 * ADT Agent might repair it (SPEC-0030): a framed card, dashed answers at 16px
 * and three answers in a row from 768px up. */
export const CUSTOM_QUIZ_CSS = `#simple-main .quiz-frame { border: 6px double #0f766e; padding: 20px 16px; }
#simple-main .quiz-answers { display: grid; grid-template-columns: 1fr; gap: 12px; }
@media (min-width: 768px) { #simple-main .quiz-answers { grid-template-columns: repeat(3, 1fr); } }
#simple-main .activity-option { width: 100%; border: 3px dashed #0f766e; font-size: 16px; }
#simple-main .activity-option .option-text { font-size: 16px; }`

/** Studio's own quiz page for the fixed-layout bundle's qz001. */
export function studioQuizPage(options: { custom?: boolean; keep?: boolean; edit?: (section: string) => string } = {}): string {
  const quiz = {
    quizId: "qz001",
    quizIndex: 0,
    afterPageId: "pg002",
    pageIds: ["pg002"],
    question: "Which rock is molten?",
    options: [
      { text: "1) Granite", explanation: "Not quite." },
      { text: "2) Lava", explanation: "Correct!" },
      { text: "3) Slate", explanation: "Try again." },
    ],
    answerIndex: 1,
    reasoning: "",
  }
  let content = renderQuizHtml(quiz as Parameters<typeof renderQuizHtml>[0], "qz001", undefined, null)
  if (options.custom) {
    content = content.replace(/<style>[\s\S]*?<\/style>/, `<style>${CUSTOM_QUIZ_CSS}</style>`)
      .replace('class="w-full max-w-3xl rounded-3xl p-10"', 'class="quiz-frame w-full"')
      .replace('class="mt-8 flex flex-col items-center gap-6"', 'class="quiz-answers"')
      // A Tailwind class no Studio template uses, so its compilation is visible.
      .replace('<header class="text-center">', '<header class="text-center tracking-[0.3em]">')
  }
  if (options.keep) content = content.replace('id="simple-main"', 'id="simple-main" data-adt-presentation="keep"')
  if (options.edit) content = options.edit(content)
  return `<!doctype html><html><head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link href="./content/tailwind_output.css" rel="stylesheet">
  </head><body><main>
${content}
  </main><script>window.correctAnswers = JSON.parse('{"qz001_o0":false,"qz001_o1":true,"qz001_o2":false}')</script></body></html>`
}

/** The fixed-layout export with its quiz page in Studio's markup, optionally
 * given its own design (SPEC-0030). */
export function makeBundleWithQuizDesign(options: Parameters<typeof studioQuizPage>[0] = {}): Buffer {
  const files = unzipSync(makeFixedLayoutBundle())
  files["qz001.html"] = strToU8(studioQuizPage(options))
  // The runtime files its pages link, so the archive imports as it is.
  files["content/tailwind_output.css"] = strToU8("/* compiled */")
  files["assets/auto-fit.js"] = strToU8("window.__ADT_AUTO_FIT__ = true;")
  files["assets/base.bundle.local.js"] = strToU8("window.__ADT_TEST__ = true;")
  return Buffer.from(zipSync(files))
}
