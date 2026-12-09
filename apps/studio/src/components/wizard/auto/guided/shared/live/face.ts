/* eslint-disable lingui/no-unlocalized-strings -- SVG attribute names and colours, not UI text */
/**
 * The live face: a faceless painted pose with an SVG face drawn on top, placed by per-pose anchors
 * measured from the paintings. Every expression is a set of numbers (eye look, lids, brows, mouth
 * shape) that the face eases toward each frame, so mouths and eyes morph instead of swapping.
 * Plain DOM on an <svg>, driven by LiveBuddy's shared animation frame.
 */
import type { AssistantId } from "@/hooks/use-assistant-prefs"

type Params = Record<string, number>

/** Mouth shapes: all use the same parameters so they morph into each other. */
export const MOUTHS = {
  smile: { mw: 21, mcy: 9, msag: 4.5, march: 0, mopen: 30, mwob: 0, mtongue: 1 },
  open: { mw: 23, mcy: 6, msag: 4.5, march: 0, mopen: 38, mwob: 0, mtongue: 1 },
  giggle: { mw: 22, mcy: 10, msag: 6, march: 0, mopen: 22, mwob: 0, mtongue: 1 },
  o: { mw: 11, mcy: 28, msag: 0, march: 12, mopen: 24, mwob: 0, mtongue: 0.45 },
  small: { mw: 13, mcy: 27, msag: 5, march: 0, mopen: 1.5, mwob: 0, mtongue: 0 },
  flat: { mw: 11, mcy: 31, msag: -1, march: 0, mopen: 0, mwob: 0, mtongue: 0 },
} satisfies Record<string, Params>

const BASE: Params = { lx: 0, ly: 0, open: 1, wide: 1, lidT: 0, lidB: 0, happy: 0, browY: 0, browT: 0, browR: 0, blush: 1, ...MOUTHS.smile }

/** Expressions: the greeting's, and the moods Add Book shows (reading, thinking, celebrating). */
export const EXPR = {
  hello: {},
  /** Wide eyes, brows up, a small "o": just arrived. */
  surprised: { wide: 1.26, open: 1.04, browY: -10, ...MOUTHS.o },
  /** Squint and giggle: poked. */
  giggle: { lidT: 0.12, lidB: 0.58, browY: -5, blush: 1.35, ...MOUTHS.giggle },
  /** Happy closed eyes, big smile. */
  joy: { happy: 1, blush: 1.3, browY: -5, ...MOUTHS.open },
  /** Lids down, eyes on the page, a small smile: reading. */
  focused: { lidT: 0.24, ly: 0.85, lx: -0.25, browY: 3, browT: -4, ...MOUTHS.small },
  /** Eyes up to the side, one brow up, a flat mouth: thinking. */
  thinking: { lx: 0.55, ly: -0.8, browR: -7, ...MOUTHS.flat },
} satisfies Record<string, Params>

interface Glasses { x: number; y: number; r: number; gap: number; lens: number; arm: number }
export interface PoseAnchor {
  size: number
  /** The painting's top edge (the hat tip), in px: head crops keep it in view. */
  top: number
  /**
   * Its own head crop (small avatars), for a character whose hat, raised hand or props are wider than the
   * shared zoom allows: how far it zooms in, and the x (px) the crop centres on (else the face).
   */
  head?: { zoom: number; x?: number }
  x: number
  y: number
  s: number
  r: number
  eye: [number, number]
  eyeRot?: number
  mouthDy?: number
  mouthDx?: number
  mouthS?: number
  browDy?: number
  cheekDy?: number
  cheekDx?: number
  happyS?: number
  glassesAt?: Partial<Glasses>
}
export interface LiveChar {
  glasses?: boolean
  lashes?: boolean
  sparkle?: boolean
  /** 1 or -1: that eye and brow sit under the hair. */
  hideEye?: 1 | -1
  eyes: [string, string, string]
  hello: PoseAnchor
  /** The painting has a layer that sits in front of the face (hair, a helmet rim). */
  front?: boolean
}

const EYES: [string, string, string] = ["#3a180c", "#2e1209", "#250d05"]

/** Every character's live face, and where it sits on the 768 px faceless hello painting. */
export const LIVE: Record<Exclude<AssistantId, "orb">, LiveChar> = {
  wizard: { eyes: ["#4a2718", "#432316", "#341709"], hello: { size: 768, top: 253, x: 398, y: 574.4, s: 1.3, r: -8.5, eye: [14.6, 19.3], eyeRot: -3.9 } },
  nerdy: {
    glasses: true,
    eyes: EYES,
    hello: { size: 768, top: 208, x: 414.8, y: 550.1, s: 1.3, r: -1.9, eye: [14.6, 20.2], mouthDy: 12, mouthS: 0.85, browDy: 3, cheekDy: -2.5, glassesAt: { x: 1.9, y: -6.1, r: -0.9, gap: 59.2, lens: 46.9, arm: 9 } },
  },
  emo: { lashes: true, hideEye: 1, eyes: EYES, front: true, hello: { size: 768, top: 268, x: 417.9, y: 576.9, s: 1.3, r: 4.2, eye: [16, 20.5] } },
  rocker: { eyes: EYES, front: true, hello: { size: 768, top: 201, x: 377.3, y: 502.2, s: 1.3, r: 0.7, eye: [17.4, 21.4] } },
  singer: { eyes: EYES, hello: { size: 768, top: 295, head: { zoom: 1.7, x: 384 }, x: 399.7, y: 519.4, s: 0.968, r: -8.5, eye: [16.3, 21.3] } },
  skater: { eyes: EYES, hello: { size: 768, top: 297, head: { zoom: 1.75, x: 378 }, x: 397.3, y: 511.4, s: 0.846, r: -4.8, eye: [19.7, 23.4] } },
  painter: { eyes: EYES, front: true, hello: { size: 768, top: 283, head: { zoom: 1.65, x: 380 }, x: 396.3, y: 515.5, s: 0.977, r: -4.2, eye: [19.2, 22.9] } },
  pirate: { eyes: EYES, hello: { size: 768, top: 285, head: { zoom: 1.5, x: 380 }, x: 424.9, y: 522.4, s: 0.83, r: -4.5, eye: [18.1, 23.8] } },
}

const C = { eye: "#432316", pupil: "#2c1309", brow: "#38180d", mouth: "#432316", tongue: "#f98e6a", cheek: "#f5c3a3", hl: "#fffdf6", frame: "#1f1b1a" }
const NS = "http://www.w3.org/2000/svg"
function el(tag: string, attrs: Record<string, string | number>, parent?: Element): SVGElement {
  const e = document.createElementNS(NS, tag) as SVGElement
  for (const k in attrs) e.setAttribute(k, String(attrs[k]))
  if (parent) parent.appendChild(e)
  return e
}
let uid = 0
const STAR = "M 0 -1 Q 0 0 1 0 Q 0 0 0 1 Q 0 0 -1 0 Q 0 0 0 -1 Z"

interface Eye { s: number; g: SVGElement; rect: SVGElement; clipG: SVGElement; sc: SVGElement; iris: SVGElement; pupil: SVGElement; hl: SVGElement; lid: SVGElement; happy: SVGElement; lash: SVGElement; sp1: SVGElement; sp2: SVGElement; spH: SVGElement }

export class Face {
  geo: PoseAnchor
  private root: SVGElement
  private head: SVGElement
  private cheeks: SVGElement[]
  private brows: SVGElement[]
  private eyes: Eye[]
  private mouth: SVGElement
  private mouthClip: SVGElement
  private tongue: SVGElement
  private glasses: SVGElement
  private irisStops: SVGElement[]
  private glassTop: number | null = null
  private lashes = false
  private sparkle = false
  private cur: Params = { ...BASE, blink: 0 }
  private tgt: Params = { ...BASE }
  private blinkStart = -1
  private blinks = 1

  constructor(svg: SVGSVGElement, ch: LiveChar) {
    const id = `lf${uid++}`
    const defs = el("defs", {}, svg)
    const ir = el("radialGradient", { id: `${id}iris`, cx: ".42", cy: ".38", r: ".7" }, defs)
    this.irisStops = ["0", ".8", "1"].map((offset) => el("stop", { offset, "stop-color": C.eye }, ir))
    const bl = el("radialGradient", { id: `${id}blush` }, defs)
    el("stop", { offset: "0", "stop-color": C.cheek }, bl)
    el("stop", { offset: ".84", "stop-color": C.cheek }, bl)
    el("stop", { offset: "1", "stop-color": C.cheek, "stop-opacity": "0" }, bl)
    this.root = el("g", {}, svg)
    this.head = el("g", {}, this.root)
    this.cheeks = [-1, 1].map(() => el("ellipse", { rx: 18.5, ry: 14.6, fill: `url(#${id}blush)` }, this.head))
    this.brows = [-1, 1].map((s) => el("path", { d: s < 0 ? "M -10 5 Q -4 -5 9 -3" : "M 10 5 Q 4 -5 -9 -3", fill: "none", stroke: C.brow, "stroke-width": 9, "stroke-linecap": "round" }, this.head))
    this.eyes = [-1, 1].map((s) => {
      const g = el("g", {}, this.head)
      const cp = el("clipPath", { id: `${id}lid${s}` }, defs)
      const rect = el("rect", { x: -40, y: -40, width: 80, height: 80 }, cp)
      const clipG = el("g", { "clip-path": `url(#${id}lid${s})` }, g)
      const sc = el("g", {}, clipG)
      const iris = el("ellipse", { fill: `url(#${id}iris)` }, sc)
      const pupil = el("ellipse", { fill: C.pupil, opacity: 0.3 }, sc)
      const hl = el("circle", { fill: C.hl }, sc)
      const lid = el("path", { fill: "none", stroke: C.eye, "stroke-width": 3.4, "stroke-linecap": "round" }, g)
      const happy = el("path", { d: "M -15 5 Q 0 -14 15 5", fill: "none", stroke: C.eye, "stroke-width": 6.4, "stroke-linecap": "round", opacity: 0 }, g)
      const lash = el("path", { fill: "none", stroke: C.eye, "stroke-width": 3.2, "stroke-linecap": "round", opacity: 0 }, g)
      const sp1 = el("path", { d: STAR, fill: C.hl, display: "none" }, sc)
      const sp2 = el("path", { d: STAR, fill: C.hl, display: "none" }, sc)
      const spH = el("path", { d: STAR, fill: C.eye, opacity: 0 }, g)
      return { s, g, rect, clipG, sc, iris, pupil, hl, lid, happy, lash, sp1, sp2, spH }
    })
    this.mouth = el("path", { fill: C.mouth, stroke: C.mouth, "stroke-linejoin": "round" }, this.head)
    const mc = el("clipPath", { id: `${id}mc` }, defs)
    this.mouthClip = el("path", {}, mc)
    this.tongue = el("ellipse", { fill: C.tongue, "clip-path": `url(#${id}mc)` }, this.head)
    this.glasses = el("g", { display: "none" }, this.head)

    const p = (this.geo = ch.hello)
    svg.setAttribute("viewBox", `0 0 ${p.size} ${p.size}`)
    this.root.setAttribute("transform", `translate(${p.x} ${p.y}) rotate(${p.r}) scale(${p.s})`)
    if (ch.glasses) {
      this.glasses.setAttribute("display", "")
      this.buildGlasses(p.glassesAt)
    }
    this.lashes = !!ch.lashes
    this.sparkle = !!ch.sparkle
    for (const e of this.eyes) {
      e.g.setAttribute("display", ch.hideEye === e.s ? "none" : "")
      e.sp1.setAttribute("display", this.sparkle ? "" : "none")
      e.sp2.setAttribute("display", this.sparkle ? "" : "none")
    }
    this.brows.forEach((br, i) => br.setAttribute("display", ch.hideEye === (i ? 1 : -1) ? "none" : ""))
    this.irisStops.forEach((st, i) => st.setAttribute("stop-color", ch.eyes[i]))
    this.render()
  }

  private buildGlasses(ga?: Partial<Glasses>) {
    const g = { x: 0, y: -1, r: 0, gap: 56, lens: 47, arm: 16, ...ga }
    const k = g.lens / 47
    const gl = this.glasses
    gl.setAttribute("transform", `translate(${g.x} ${g.y}) rotate(${g.r})`)
    for (const s of [-1, 1]) {
      el("circle", { cx: s * g.gap, cy: 0, r: g.lens, fill: "rgba(255,255,255,.07)", stroke: C.frame, "stroke-width": 6 }, gl)
      el("path", { d: `M ${s * (g.gap + 40 * k)} ${-26 * k} A ${g.lens} ${g.lens} 0 0 ${s < 0 ? 1 : 0} ${s * (g.gap + 24 * k)} ${-40 * k}`, fill: "none", stroke: "#fff", "stroke-opacity": 0.45, "stroke-width": 2.4, "stroke-linecap": "round" }, gl)
      el("path", { d: `M ${s * (g.gap + g.lens + 3)} -3 L ${s * (g.gap + g.lens + g.arm)} -3`, stroke: C.frame, "stroke-width": 9, "stroke-linecap": "round" }, gl)
    }
    const b = g.gap - g.lens + 2
    el("path", { d: `M ${-b} -13 Q 0 -19 ${b} -13`, fill: "none", stroke: C.frame, "stroke-width": 6, "stroke-linecap": "round" }, gl)
    this.glassTop = g.y - g.lens + 4
  }

  /** Ease toward an expression (or jump to it with `instant`). */
  set(t: Params, instant = false) {
    this.tgt = { ...BASE, ...t }
    if (instant) Object.assign(this.cur, this.tgt)
    this.render()
  }

  blink(now: number) {
    this.blinkStart = now
    this.blinks = Math.random() < 0.2 ? 2 : 1
  }

  /** One frame. Returns whether anything is still moving. */
  tick(dt: number, now: number): boolean {
    let moving = false
    const k = 1 - Math.exp(-dt / 75)
    for (const key in this.tgt) {
      const d = this.tgt[key] - this.cur[key]
      if (Math.abs(d) > 0.002) {
        this.cur[key] += d * k
        moving = true
      } else this.cur[key] = this.tgt[key]
    }
    if (this.blinkStart >= 0) {
      const t = now - this.blinkStart
      const one = 240
      if (t >= one * this.blinks) {
        this.cur.blink = 0
        this.blinkStart = -1
      } else {
        const u = t % one
        this.cur.blink = u < 70 ? u / 70 : u < 110 ? 1 : Math.max(0, 1 - (u - 110) / 130)
        moving = true
      }
    }
    this.render()
    return moving
  }

  private render() {
    const p = this.cur
    const g = this.geo
    const f = (n: number) => n.toFixed(2)
    const EK = 1.13
    const rx = g.eye[0] * EK
    const ry = g.eye[1] * EK
    this.head.setAttribute("transform", `translate(${f(p.lx * 2.4)} ${f(p.ly * 1.8)})`)
    this.cheeks.forEach((c, i) => {
      const s = i ? 1 : -1
      const cx = s * (75 + (g.cheekDx ?? 0))
      c.setAttribute("transform", `translate(${cx} ${28 + (g.cheekDy ?? 0)}) scale(${(0.9 + 0.1 * p.blush).toFixed(3)})`)
      c.setAttribute("opacity", Math.min(1, p.blush).toFixed(3))
    })
    this.brows.forEach((b, i) => {
      const s = i ? 1 : -1
      let y = -41 + (g.browDy ?? 0) + p.browY + (s > 0 ? p.browR : 0) + p.ly * 1.4
      if (this.glassTop != null) y = Math.max(y, this.glassTop + 7 + Math.abs(p.browT) * 0.5)
      b.setAttribute("transform", `translate(${f(s * 58 + p.lx * 1.2)} ${f(y)}) rotate(${f(s * p.browT)})`)
    })
    const open = p.open * (1 - p.blink * 0.92)
    const sc = p.wide
    for (const e of this.eyes) {
      e.g.setAttribute("transform", `translate(${f(e.s * 50 + p.lx * 5.5)} ${f(p.ly * 4.5)}) rotate(${g.eyeRot ?? 0})`)
      e.sc.setAttribute("transform", `scale(${sc.toFixed(3)} ${(sc * open).toFixed(3)})`)
      e.iris.setAttribute("rx", String(rx))
      e.iris.setAttribute("ry", String(ry))
      e.pupil.setAttribute("rx", String(rx * 0.55))
      e.pupil.setAttribute("ry", String(ry * 0.55))
      e.pupil.setAttribute("cx", f(p.lx * 3))
      e.pupil.setAttribute("cy", f(p.ly * 2.5 + 1))
      e.hl.setAttribute("r", f(rx * 0.37))
      const hlOn = open > 0.4 ? "1" : "0"
      e.hl.setAttribute("opacity", hlOn)
      e.sp1.setAttribute("opacity", hlOn)
      e.sp2.setAttribute("opacity", hlOn)
      e.hl.setAttribute("cx", f(rx * 0.24 - p.lx * 1.2))
      e.hl.setAttribute("cy", f(-ry * 0.34 - p.ly))
      const R = ry * sc * open + 2
      const top = -R + p.lidT * 2 * R * 0.9
      const bot = R - p.lidB * 2 * R * 0.9
      e.rect.setAttribute("y", f(top))
      e.rect.setAttribute("height", f(Math.max(0, bot - top)))
      const vis = 1 - p.happy
      e.clipG.setAttribute("opacity", vis.toFixed(3))
      if (p.lidT > 0.03 && open > 0.3) {
        const ey = ry * sc * open
        const hw = rx * sc * Math.sqrt(Math.max(0, 1 - (top / ey) ** 2))
        e.lid.setAttribute("d", `M ${-hw - 1} ${top + 1.5} Q 0 ${top - 1.5} ${hw + 1} ${top + 1.5}`)
        e.lid.setAttribute("opacity", (Math.min(1, p.lidT * 7) * vis).toFixed(3))
      } else e.lid.setAttribute("opacity", "0")
      e.happy.setAttribute("opacity", p.happy.toFixed(3))
      e.happy.setAttribute("transform", `scale(${g.happyS ?? 1})`)
      if (this.sparkle) {
        const ox = -p.lx * 1.2
        const oy = -p.ly
        e.sp1.setAttribute("transform", `translate(${f(-rx * 0.38 + ox)} ${f(ry * 0.2 + oy)}) scale(${f(rx * 0.3)})`)
        e.sp2.setAttribute("transform", `translate(${f(rx * 0.35 + ox)} ${f(ry * 0.52 + oy)}) scale(${f(rx * 0.19)})`)
        const hs = g.happyS ?? 1
        e.spH.setAttribute("transform", `translate(${f(e.s * 15 * hs)} ${f(-11 * hs)}) scale(${f(4.2 * hs)})`)
        e.spH.setAttribute("opacity", p.happy.toFixed(3))
      } else e.spH.setAttribute("opacity", "0")
      if (!this.lashes) e.lash.setAttribute("opacity", "0")
      else {
        const ox = e.s * rx * 0.78 * sc
        const oy = -ry * 0.62 * sc * open
        e.lash.setAttribute("d", `M ${ox} ${oy} q ${e.s * 5} -2 ${e.s * 8} -7`)
        e.lash.setAttribute("opacity", (vis * (open > 0.3 ? 1 : 0)).toFixed(2))
      }
    }
    // The mouth, from its parameters: a top and a bottom lip line, closed into one shape.
    const ms = g.mouthS ?? 1
    const mdx = g.mouthDx ?? 0
    const w = p.mw * ms
    const cy = p.mcy + (g.mouthDy ?? 0)
    const N = 24
    const mopen = p.mopen * ms
    const march = p.march * ms
    const top: [number, number][] = []
    const bot: [number, number][] = []
    for (let i = 0; i <= N; i++) {
      const u = -1 + (2 * i) / N
      const q = Math.sqrt(Math.max(0, 1 - u * u))
      const qf = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), 3)), 0.5)
      const wob = p.mwob * 2.6 * Math.sin(u * Math.PI * 2)
      const yt = cy + p.msag * (1 - u * u) - march * q + wob
      top.push([u * w + mdx, yt])
      bot.push([u * w + mdx, yt + mopen * (march > 0 ? q : qf)])
    }
    let d = `M ${f(top[0][0])} ${f(top[0][1])}`
    for (let i = 1; i <= N; i++) d += ` L ${f(top[i][0])} ${f(top[i][1])}`
    for (let i = N; i >= 0; i--) d += ` L ${f(bot[i][0])} ${f(bot[i][1])}`
    d += " Z"
    this.mouth.setAttribute("d", d)
    this.mouthClip.setAttribute("d", d)
    this.mouth.setAttribute("stroke-width", f(4.6 + 0.6 * Math.max(0, 1 - p.mopen / 6)))
    this.tongue.setAttribute("cx", String(mdx))
    this.tongue.setAttribute("cy", f(cy + p.msag + mopen * 0.86 - march * 0.2))
    this.tongue.setAttribute("rx", f(w * 0.62))
    this.tongue.setAttribute("ry", f(Math.max(0, mopen * 0.4)))
    this.tongue.setAttribute("opacity", p.mtongue.toFixed(3))
  }
}

/** The faceless painting, and the layer drawn over the face when the character has one (hair, a hat rim). */
export function livePictures(id: Exclude<AssistantId, "orb">): { face: string; front: string | null } {
  const dir = `/add-book/assistants/${id}`
  return { face: `${dir}/hello-face.webp`, front: LIVE[id].front ? `${dir}/hello-front.webp` : null }
}
