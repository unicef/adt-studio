import { describe, expect, it } from "vitest"
import { isImageId } from "../image-id.js"
import { getTextCatalogCategory } from "../text-catalog.js"
import { isTtsExcluded } from "../speech.js"

/**
 * One example per place that mints image ids (#970). A new way of minting an
 * image id belongs in this table and in `isImageId`: until both are updated,
 * its captions are listed under Text and the "Image captions" read-aloud
 * switch does not mute them.
 */
const IMAGE_IDS: Array<[id: string, mintedBy: string]> = [
  ["pg005_im001", "PDF extraction (packages/pdf/src/extract.ts)"],
  ["pg005006_im012", "PDF extraction, on a spread page"],
  ["pg005_im1000", "PDF extraction, past the three-digit padding"],
  ["pg005_page", "the page image (packages/pdf/src/extract.ts)"],
  ["pg005_im001_crop_v1", "pipeline cropping (packages/storage/src/book-storage.ts)"],
  ["pg005_im001_seg001_v1", "pipeline segmentation (packages/storage/src/book-storage.ts)"],
  ["pg005_im001_seg001_v1_crop_v2", "pipeline cropping of a segment"],
  ["pg005_im001_crop1", "hand crop of a PDF image (POST /images)"],
  ["pg005_upload1", "Storyboard upload (POST /images/upload)"],
  ["pg005_upload1_crop1", "hand crop of an uploaded image"],
  ["pg005_ai1", "AI generation, no reference image (POST /images/ai-generate)"],
  ["pg005_ai1_crop2", "hand crop of an AI-generated image"],
  ["pg005_upload1_ai1", "AI generation from an uploaded image"],
  ["pg005_im001_ai3", "AI generation from a PDF image"],
  ["pg005_page_crop1", "hand crop of the page image"],
  ["pg005_im001_tr_pt-BR", "image translation of a PDF image"],
  ["pg005_upload1_tr_es", "image translation of an uploaded image"],
  ["pg005_ai1_tr_fr", "image translation of an AI-generated image"],
]

/** Ids of everything else that reaches the text catalog. */
const NOT_IMAGE_IDS = [
  "pg005_gp001_tx001",
  "pg005_t001",
  "pg005_sec001",
  "pg005_n0001",
  "pg001_s11",
  "qz001_que",
  "qz001_o1",
  "gl001",
  "gl001_def",
  "gl_manual_1",
  "toc_001",
  // Ordinary words that are also image roots, away from a page id.
  "pg005_sec001_ans_ai1",
  "pg005_sec001_ans_upload1",
  "pg005_sec001_ans_page",
  "pg005_sec001_activity_0123456789abcdef01234567",
  "activity_gen_next_page",
  "activity_gen_ai1",
  // A root must end where the id's next part begins.
  "pg005_pagenumber",
  "pg005_aim001",
  "pg005_ai",
  "pg005_upload",
]

describe("isImageId", () => {
  it.each(IMAGE_IDS)("recognises %s — %s", (id) => {
    expect(isImageId(id)).toBe(true)
  })

  it.each(NOT_IMAGE_IDS)("does not mistake %s for an image", (id) => {
    expect(isImageId(id)).toBe(false)
  })

  it("still recognises an image id that carries a voice-slot suffix", () => {
    expect(isImageId("pg005_im001--secondary")).toBe(true)
    expect(isImageId("pg005_upload1--secondary")).toBe(true)
  })
})

describe("image captions in the text catalog (#970)", () => {
  it.each(IMAGE_IDS)("lists the caption of %s under Captions", (id) => {
    expect(getTextCatalogCategory(id)).toBe("captions")
  })

  it.each(NOT_IMAGE_IDS)("does not list %s under Captions", (id) => {
    expect(getTextCatalogCategory(id)).not.toBe("captions")
  })

  it("keeps an activity answer an answer whatever its key looks like", () => {
    expect(getTextCatalogCategory("pg005_sec001_ans_im001")).toBe("answers")
    expect(getTextCatalogCategory("pg005_sec001_ans_ai1")).toBe("answers")
  })

  it("the Image captions switch mutes them, and the Text switch does not", () => {
    for (const id of ["pg005_upload1", "pg005_ai1", "pg005_upload1_ai1", "pg005_upload1_crop1"]) {
      expect(isTtsExcluded(id, { excluded_categories: ["captions"] })).toBe(true)
      expect(isTtsExcluded(id, { excluded_categories: ["text"] })).toBe(false)
    }
  })
})
