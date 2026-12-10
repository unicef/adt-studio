/**
 * The one rule for "is this id an image id?" (#970).
 *
 * Nothing records an id's type, so the shape the minting code gives it is the
 * only evidence. Every image id starts from one of four roots, and everything
 * derived from an image only ever appends to its source's id:
 *
 * | Root                | Minted in                                              |
 * |---------------------|--------------------------------------------------------|
 * | `{pageId}_im{NNN}`  | PDF extraction (`packages/pdf/src/extract.ts`)          |
 * | `{pageId}_upload{N}`| Storyboard upload (`POST /images/upload`)               |
 * | `{pageId}_ai{N}`    | AI generation with no reference (`POST /images/ai-generate`) |
 * | `{pageId}_page`     | the page image (`packages/pdf/src/extract.ts`)          |
 *
 * | Suffix              | Minted in                                              |
 * |---------------------|--------------------------------------------------------|
 * | `_crop_v{N}`        | pipeline cropping (`packages/storage/src/book-storage.ts`) |
 * | `_seg{NNN}_v{N}`    | pipeline segmentation (same)                            |
 * | `_crop{N}`          | hand crop in the Storyboard (`POST /images`)            |
 * | `_ai{N}`            | AI generation from a reference image                    |
 * | `_tr_{lang}`        | image translation                                       |
 *
 * So an id is an image id exactly when it contains a root. The `_im{NNN}` root
 * is matched anywhere, as it always was, so ids in older books keep their
 * category. The three newer roots are matched only directly after a page id:
 * `upload1`, `ai1` and `page` are ordinary words, and a text id that merely
 * contains one of them (an activity answer key, an id a model made up) must not
 * become an image.
 *
 * A new way of minting image ids must be added here, and to the table in
 * `__tests__/image-id.test.ts`. Until it is, its captions are listed as text.
 *
 * Images imported from another ADT keep the ids that ADT gave them, which can
 * be anything, so this rule cannot recognise the ones that follow no shape
 * above. Recording each entry's type instead of deriving it is the fix for
 * that, and needs a spec (see #970, "Out of scope").
 */
const IMAGE_ID_RE =
  /(?:^|_)im\d{3,}(?![A-Za-z0-9])|^pg\d+_(?:upload\d+|ai\d+|page)(?![A-Za-z0-9])/

export function isImageId(id: string): boolean {
  return IMAGE_ID_RE.test(id)
}
