/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */

/**
 * A made-up picture book as a PDF, built in the browser: a cover, a blank page, then story pages
 * (a coloured picture, a big page number, lines of "text"), and a back cover. Lets the lab try any
 * page count (a 300-page book) without uploading a real book. Pure ASCII, so string length = bytes.
 */
const W = 420
const H = 560
const COLORS = ["0.56 0.78 0.98", "0.62 0.88 0.66", "0.99 0.80 0.52", "0.93 0.62 0.70", "0.74 0.68 0.96", "0.55 0.86 0.86"]

function pageContent(n: number, total: number): string {
  const ops: string[] = []
  const text = (x: number, y: number, size: number, s: string) => ops.push(`BT /F1 ${size} Tf ${x} ${y} Td (${s}) Tj ET`)
  if (n === 2) return "" // blank page
  if (n === 1 || n === total) {
    ops.push(`${COLORS[0]} rg 0 0 ${W} ${H} re f`)
    ops.push("1 0.86 0.3 rg 300 420 60 60 re f")
    ops.push("0.2 0.6 0.25 rg 0 0 420 150 re f")
    ops.push("0.95 0.35 0.15 rg 150 150 120 70 re f")
    ops.push("0.1 0.1 0.3 rg")
    if (n === 1) {
      text(60, 470, 34, "The Sample Book")
      text(60, 440, 14, `A made-up story in ${total} pages`)
    } else text(140, 470, 34, "The End")
    return ops.join("\n")
  }
  const c = COLORS[n % COLORS.length]
  ops.push("1 0.99 0.95 rg 0 0 420 560 re f")
  ops.push(`${c} rg 30 250 360 270 re f`)
  ops.push("1 1 1 rg 60 300 80 80 re f")
  ops.push("0.15 0.15 0.2 rg")
  text(170, 360, 72, String(n))
  ops.push("0.6 0.6 0.65 rg")
  for (let i = 0; i < 6; i++) ops.push(`40 ${200 - i * 24} ${i === 5 ? 180 : 340} 9 re f`)
  text(196, 30, 11, String(n))
  return ops.join("\n")
}

export function samplePdf(pages: number): File {
  const parts: string[] = ["%PDF-1.4\n"]
  const offsets: number[] = []
  let length = parts[0].length
  const add = (id: number, body: string) => {
    offsets[id] = length
    const s = `${id} 0 obj\n${body}\nendobj\n`
    parts.push(s)
    length += s.length
  }
  const pageIds = Array.from({ length: pages }, (_, i) => 4 + i * 2)
  add(1, "<< /Type /Catalog /Pages 2 0 R >>")
  add(2, `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages} >>`)
  add(3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
  pageIds.forEach((id, i) => {
    const content = pageContent(i + 1, pages)
    add(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${id + 1} 0 R >>`)
    add(id + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  })
  const count = 4 + pages * 2
  const xref = [`xref\n0 ${count}\n`, "0000000000 65535 f \n"]
  for (let i = 1; i < count; i++) xref.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`)
  parts.push(xref.join(""), `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`)
  return new File([parts.join("")], `sample-book-${pages}p.pdf`, { type: "application/pdf" })
}

/** Hands a PDF to Add Book's own file input, as if the user had picked it. */
export function pickPdf(file: File) {
  const input = document.querySelector<HTMLInputElement>("input[type=file][accept='application/pdf']")
  if (!input) return
  const dt = new DataTransfer()
  dt.items.add(file)
  input.files = dt.files
  input.dispatchEvent(new Event("change", { bubbles: true }))
}
