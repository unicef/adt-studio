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
/** Every hello painting is this square, in px. */
export const PAINTING_PX = 768
/** Every character's face scale: the paintings share one build, so one face size fits all (see art/wizard-character.md). */
const FACE_SCALE = 1.3

export interface PoseAnchor {
  /** The painting's top edge (the hat tip), in px: head crops keep it in view. */
  top: number
  x: number
  y: number
  r: number
  eye: [number, number]
  eyeRot?: number
  mouthDy?: number
  mouthDx?: number
  mouthS?: number
  browDy?: number
  cheekDy?: number
  glassesAt?: Partial<Glasses>
}
export interface LiveChar {
  glasses?: boolean
  lashes?: boolean
  /** 1 or -1: that eye and brow sit under the hair. */
  hideEye?: 1 | -1
  eyes: [string, string, string]
  hello: PoseAnchor
  /** The painting has a layer that sits in front of the face (hair, a helmet rim). */
  front?: boolean
  /** A beard and moustache drawn with the face: they follow the jaw and lag a little behind it. */
  beard?: "long" | "short"
  /** The eyes stay closed (calm lids; happy arcs in joy). */
  eyesClosed?: boolean
  /** Brow colour and thickness, when they aren't the default dark ones (grey, bushy). */
  brows?: { color: string; width: number }
  /** 1 or -1: an eye patch over that eye, its strap running off the page. */
  patch?: 1 | -1
  /**
   * Thin wire glasses: "round" lenses wide enough for the whole eye, or "halfmoon" reading glasses low on the
   * eyes. With a `tint` they are dark glasses whose shine slides as
   * the face turns (set `eyesClosed` too for closed eyes behind them). They sit under the beard, and ride the face: up when the cheeks lift, a
   * little down while talking, tilting with the brows, easing behind the face like a real frame.
   */
  specs?: { kind: "round" | "halfmoon"; color: string; tint?: string }
}

/** Thin wire glasses around the eyes (at x ±50): clear lenses, a soft glint, arms running to the page edges. */
function buildSpecs(sp: NonNullable<LiveChar["specs"]>, parent: SVGElement) {
  const g = el("g", {}, parent)
  const wire = { fill: "none", stroke: sp.color, "stroke-width": 3.6, "stroke-linecap": "round", "stroke-linejoin": "round" }
  const glint = { fill: "none", stroke: "#fff", "stroke-opacity": sp.tint ? 0.6 : 0.5, "stroke-width": 2.4, "stroke-linecap": "round" }
  const lens = sp.tint ?? "rgba(255,255,255,.08)"
  const shine = el("g", {}, g)
  for (const s of [-1, 1]) {
    const cx = s * 50
    if (sp.kind === "round") {
      el("circle", { cx, cy: 0, r: 33, ...wire, fill: lens }, g)
      g.appendChild(shine)
      el("path", { d: `M ${cx - 22} -19 A 28 28 0 0 1 ${cx - 6} -28`, ...glint }, shine)
      if (sp.tint) el("circle", { cx: cx + 17, cy: 16, r: 3, fill: "#fff", "fill-opacity": 0.35 }, shine)
      el("path", { d: `M ${s * 83} -6 L ${s * 106} -11`, ...wire }, g)
    } else {
      el("path", { d: `M ${cx - 30} 6 L ${cx + 30} 6 A 30 27 0 0 1 ${cx - 30} 6 Z`, ...wire, fill: lens }, g)
      g.appendChild(shine)
      el("path", { d: `M ${cx - 19} 24 Q ${cx - 8} 30 ${cx + 6} 28`, ...glint }, shine)
      el("path", { d: `M ${s * 80} 6 L ${s * 106} 0`, ...wire }, g)
    }
  }
  el("path", sp.kind === "round" ? { d: "M -17 -6 Q 0 -14 17 -6", ...wire } : { d: "M -20 6 Q 0 -2 20 6", ...wire }, g)
  return { g, shine }
}

const EYES: [string, string, string] = ["#3a180c", "#2e1209", "#250d05"]

/**
 * Every character's live face on its faceless hello painting. Anchors are in painting px (PAINTING_PX
 * square): `x`/`y` the face centre, `r` its tilt in degrees, `eye` the iris radii.
 */
export const LIVE: Record<AssistantId, LiveChar> = {
  wizard: { eyes: ["#4a2718", "#432316", "#341709"], hello: { top: 253, x: 398, y: 574.4, r: -8.5, eye: [14.6, 19.3], eyeRot: -3.9 } },
  nerdy: {
    glasses: true,
    eyes: EYES,
    hello: { top: 208, x: 414.8, y: 550.1, r: -1.9, eye: [14.6, 20.2], mouthDy: 12, mouthS: 0.85, browDy: 3, cheekDy: -2.5, glassesAt: { x: 1.9, y: -6.1, r: -0.9, gap: 59.2, lens: 46.9, arm: 9 } },
  },
  // Emo: the mouth sits a little left of centre so its corner never runs under the fringe (joy, giggle).
  emo: { lashes: true, hideEye: 1, eyes: EYES, front: true, hello: { top: 268, x: 417.9, y: 576.9, r: 4.2, eye: [16, 20.5], mouthDx: -6 } },
  rocker: { eyes: EYES, hello: { top: 201, x: 377.3, y: 502.2, r: 0.7, eye: [17.4, 21.4] } },
  singer: { eyes: EYES, hello: { top: 254, x: 407.2, y: 545.3, r: -6.4, eye: [16.5, 21.5] } },
  skater: { eyes: EYES, hello: { top: 214, x: 416.1, y: 547.9, r: -8.7, eye: [16.5, 21.5] } },
  painter: { eyes: EYES, hello: { top: 247, x: 405.6, y: 527, r: 0.6, eye: [16.5, 21.5] } },
  pirate: { eyes: EYES, patch: -1, hello: { top: 214, x: 415.1, y: 528.0, r: -4, eye: [16.5, 21.5] } },
  player: { eyes: EYES, hello: { top: 143, x: 392.8, y: 399.3, r: 10.2, eye: [16.5, 21.5] } },
  // The sensei: grey brows and a long beard that moves with the jaw; the mouth sits lower so the moustache clears his eyes.
  karateka: { eyes: EYES, beard: "long", brows: { color: "#9c968c", width: 12 }, hello: { top: 149, x: 414.2, y: 450.8, r: 2.2, eye: [16.5, 21.5], mouthDy: 18 } },
}

const C = { eye: "#432316", pupil: "#2c1309", brow: "#38180d", mouth: "#432316", tongue: "#f98e6a", cheek: "#f5c3a3", hl: "#fffdf6", frame: "#1f1b1a", hair: "#f5f2ed", hairLine: "#a49c90", strand: "#cdc5b8" }
/** Where the mouth's bottom and top sit (at its centre) in the hello smile: the beard and moustache are drawn for it. */
const SMILE_BOTTOM = MOUTHS.smile.mcy + MOUTHS.smile.msag + MOUTHS.smile.mopen
const SMILE_TOP = MOUTHS.smile.mcy + MOUTHS.smile.msag
const NS = "http://www.w3.org/2000/svg"
function el(tag: string, attrs: Record<string, string | number>, parent?: Element): SVGElement {
  const e = document.createElementNS(NS, tag) as SVGElement
  for (const k in attrs) e.setAttribute(k, String(attrs[k]))
  if (parent) parent.appendChild(e)
  return e
}
let uid = 0

interface Eye { s: number; g: SVGElement; rect: SVGElement; clipG: SVGElement; sc: SVGElement; iris: SVGElement; pupil: SVGElement; hl: SVGElement; lid: SVGElement; happy: SVGElement; lash: SVGElement; closed: SVGElement }
interface Beard { kind: "long" | "short"; body: SVGElement; strands: SVGElement; tache: SVGElement[] }

/** The beard's outline for a jaw drop `j` (its top hugs the mouth) and a tip that trails by `tj` and sways by `sw`. */
function beardPath(kind: "long" | "short", j: number, tj: number, sw: number): { body: string; strands: string } {
  const f = (n: number) => n.toFixed(1)
  const top = `C 50 ${f(44 + j)} 30 ${f(58 + j)} 0 ${f(58 + j)} C -30 ${f(58 + j)} -50 ${f(44 + j)}`
  if (kind === "short") {
    return {
      body: `M -62 20 C -66 56 ${f(-40 + sw * 0.3)} ${f(86 + tj * 0.6)} ${f(sw * 0.4)} ${f(90 + tj * 0.7)} C ${f(40 + sw * 0.3)} ${f(86 + tj * 0.6)} 66 56 62 20 ${top} -62 20 Z`,
      strands: `M -30 ${f(66 + j)} Q -24 ${f(76 + tj * 0.5)} ${f(-16 + sw * 0.2)} ${f(82 + tj * 0.6)} M 0 ${f(68 + j)} L ${f(sw * 0.3)} ${f(84 + tj * 0.6)} M 30 ${f(66 + j)} Q 24 ${f(76 + tj * 0.5)} ${f(16 + sw * 0.2)} ${f(82 + tj * 0.6)}`,
    }
  }
  return {
    body: `M -64 18 C -70 60 ${f(-52 + sw * 0.2)} ${f(100 + tj * 0.4)} ${f(-26 + sw * 0.5)} ${f(128 + tj * 0.55)} C ${f(-14 + sw * 0.7)} ${f(142 + tj * 0.6)} ${f(-6 + sw * 0.9)} ${f(160 + tj * 0.65)} ${f(sw)} ${f(178 + tj * 0.7)} C ${f(6 + sw * 0.9)} ${f(160 + tj * 0.65)} ${f(14 + sw * 0.7)} ${f(142 + tj * 0.6)} ${f(26 + sw * 0.5)} ${f(128 + tj * 0.55)} C ${f(52 + sw * 0.2)} ${f(100 + tj * 0.4)} 70 60 64 18 ${top} -64 18 Z`,
    strands: `M -36 ${f(70 + j)} Q ${f(-30 + sw * 0.3)} ${f(104 + tj * 0.45)} ${f(-14 + sw * 0.6)} ${f(128 + tj * 0.55)} M 0 ${f(72 + j)} Q ${f(2 + sw * 0.5)} ${f(120 + tj * 0.55)} ${f(sw * 0.9)} ${f(160 + tj * 0.65)} M 36 ${f(70 + j)} Q ${f(30 + sw * 0.3)} ${f(104 + tj * 0.45)} ${f(14 + sw * 0.6)} ${f(128 + tj * 0.55)}`,
  }
}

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
  /** How far the eyes may look around: less behind glasses, so they stay inside the lenses. */
  private lookRoom = 1
  private beard: Beard | null = null
  private eyesClosed = false
  private specs: { g: SVGElement; shine: SVGElement } | null = null
  /** The wire glasses' own lift and tilt, eased a little behind the face. */
  private spec = { y: 0, r: 0 }
  /** The beard's own motion: the jaw, the tip trailing it, the sway, and the moustache, each eased more slowly than the mouth. */
  private hair = { jaw: 0, tip: 0, sway: 0, tache: 0, curl: 0 }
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
      const closed = el("path", { d: "M -17 -3 Q 0 8 17 -3", fill: "none", stroke: C.eye, "stroke-width": 5.5, "stroke-linecap": "round", display: "none" }, g)
      return { s, g, rect, clipG, sc, iris, pupil, hl, lid, happy, lash, closed }
    })
    if (ch.specs) this.specs = buildSpecs(ch.specs, this.head)
    // The beard sits under the mouth (the mouth opens over its top edge); the moustache sits over it.
    const hairAttrs = { fill: C.hair, stroke: C.hairLine, "stroke-width": 2.6, "stroke-linejoin": "round" }
    const beardG = el("g", { display: ch.beard ? "" : "none" }, this.head)
    const body = el("path", hairAttrs, beardG)
    const strands = el("path", { fill: "none", stroke: C.strand, "stroke-width": 2.2, "stroke-linecap": "round" }, beardG)
    this.mouth = el("path", { fill: C.mouth, stroke: C.mouth, "stroke-linejoin": "round" }, this.head)
    const mc = el("clipPath", { id: `${id}mc` }, defs)
    this.mouthClip = el("path", {}, mc)
    this.tongue = el("ellipse", { fill: C.tongue, "clip-path": `url(#${id}mc)` }, this.head)
    const tacheG = el("g", { display: ch.beard ? "" : "none" }, this.head)
    const tache = [1, -1].map((s) =>
      el("path", { ...hairAttrs, d: `M 0 6 C ${-10 * s} -3 ${-30 * s} -4 ${-44 * s} 5 C ${-56 * s} 13 ${-62 * s} 26 ${-56 * s} 36 C ${-50 * s} 25 ${-38 * s} 20 ${-25 * s} 20 C ${-13 * s} 20 ${-5 * s} 17 0 13 Z` }, tacheG),
    )
    if (ch.beard) this.beard = { kind: ch.beard, body, strands, tache }
    if (ch.patch) {
      // Drawn for the left eye and mirrored for the right one.
      const pg = el("g", { transform: `scale(${-ch.patch} 1)` }, this.head)
      const strap = { fill: "none", stroke: "#3a2418", "stroke-width": 5, "stroke-linecap": "round" }
      el("path", { ...strap, d: "M -36 -18 L 40 -112" }, pg)
      el("path", { ...strap, d: "M -76 2 L -124 10" }, pg)
      el("ellipse", { cx: -50, cy: 0, rx: 28, ry: 25, fill: "#1d1918" }, pg)
      el("path", { d: "M -66 -12 Q -58 -19 -46 -19", fill: "none", stroke: "#fff", "stroke-opacity": 0.28, "stroke-width": 3, "stroke-linecap": "round" }, pg)
    }
    this.glasses = el("g", { display: "none" }, this.head)

    const p = (this.geo = ch.hello)
    svg.setAttribute("viewBox", `0 0 ${PAINTING_PX} ${PAINTING_PX}`)
    this.root.setAttribute("transform", `translate(${p.x} ${p.y}) rotate(${p.r}) scale(${FACE_SCALE})`)
    if (ch.glasses) {
      this.glasses.setAttribute("display", "")
      this.buildGlasses(p.glassesAt)
    }
    this.lashes = !!ch.lashes
    this.lookRoom = ch.glasses ? 0.6 : ch.specs ? 0.8 : 1
    for (const e of this.eyes) e.g.setAttribute("display", ch.hideEye === e.s || ch.patch === e.s ? "none" : "")
    this.brows.forEach((br, i) => br.setAttribute("display", ch.hideEye === (i ? 1 : -1) ? "none" : ""))
    this.eyesClosed = !!ch.eyesClosed
    if (this.eyesClosed) {
      for (const e of this.eyes) {
        e.clipG.setAttribute("display", "none")
        e.lid.setAttribute("display", "none")
        e.lash.setAttribute("display", "none")
        e.closed.setAttribute("display", "")
      }
    }
    if (ch.brows) for (const br of this.brows) {
      br.setAttribute("stroke", ch.brows.color)
      br.setAttribute("stroke-width", String(ch.brows.width))
    }
    // A moved mouth takes the beard with it (the moustache gets mouthDx in render).
    if (p.mouthDy || p.mouthDx) beardG.setAttribute("transform", `translate(${p.mouthDx ?? 0} ${p.mouthDy ?? 0})`)
    if (p.mouthDy) tacheG.setAttribute("transform", `translate(0 ${p.mouthDy})`)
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
    this.tgt.lx *= this.lookRoom
    this.tgt.ly *= this.lookRoom
    if (instant) {
      Object.assign(this.cur, this.tgt)
      this.hair = this.hairTarget()
      this.spec = this.specTarget()
    }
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
    if (this.beard) {
      // The jaw follows the mouth; the tip, the sway and the moustache follow more slowly, so the beard swings.
      const t = this.hairTarget()
      const h = this.hair
      const ease = (key: keyof typeof h, ms: number) => {
        const d = t[key] - h[key]
        if (Math.abs(d) > 0.02) {
          h[key] += d * (1 - Math.exp(-dt / ms))
          moving = true
        } else h[key] = t[key]
      }
      ease("jaw", 60)
      ease("tache", 70)
      ease("curl", 90)
      ease("tip", 170)
      ease("sway", 240)
    }
    if (this.specs) {
      const t = this.specTarget()
      for (const key of ["y", "r"] as const) {
        const d = t[key] - this.spec[key]
        if (Math.abs(d) > 0.02) {
          this.spec[key] += d * (1 - Math.exp(-dt / 120))
          moving = true
        } else this.spec[key] = t[key]
      }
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

  /** Where the beard is heading for the current mouth: the jaw drops with the mouth's bottom, the moustache rides its top. */
  private hairTarget() {
    const p = this.cur
    const ms = this.geo.mouthS ?? 1
    // The same space render() draws the mouth in: only the arch and opening scale with mouthS.
    const top = p.mcy + p.msag - p.march * ms
    const bottom = top + p.mopen * ms
    const jaw = bottom - SMILE_BOTTOM
    return { jaw, tip: jaw, sway: -p.lx * 12, tache: Math.max(-6, Math.min(5, (top - SMILE_TOP) * 0.35)), curl: p.happy * 8 + (p.msag - MOUTHS.smile.msag) * 1.5 }
  }

  /** Where the wire glasses head: lifted by a smile or wide eyes, nudged down by an open mouth, tilted with the brows. */
  private specTarget() {
    const p = this.cur
    return { y: -p.happy * 5 - Math.max(0, p.wide - 1) * 12 + Math.max(0, p.mopen - MOUTHS.smile.mopen) * 0.12, r: p.browT * 0.35 + p.lx * 1.5 }
  }

  private render() {
    const p = this.cur
    const g = this.geo
    const f = (n: number) => n.toFixed(2)
    const EK = 1.13
    const rx = g.eye[0] * EK
    const ry = g.eye[1] * EK
    this.head.setAttribute("transform", `translate(${f(p.lx * 2.4)} ${f(p.ly * 1.8)})`)
    if (this.specs) {
      this.specs.g.setAttribute("transform", `translate(0 ${f(this.spec.y)}) rotate(${f(this.spec.r)})`)
      // The shine on the lenses slides against the turn of the face, like light on a curved lens.
      this.specs.shine.setAttribute("transform", `translate(${f(-p.lx * 4)} ${f(-p.ly * 3)})`)
    }
    this.cheeks.forEach((c, i) => {
      const s = i ? 1 : -1
      c.setAttribute("transform", `translate(${s * 75} ${28 + (g.cheekDy ?? 0)}) scale(${(0.9 + 0.1 * p.blush).toFixed(3)})`)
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
      e.hl.setAttribute("opacity", open > 0.4 ? "1" : "0")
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
      if (this.eyesClosed) e.closed.setAttribute("opacity", (1 - p.happy).toFixed(3))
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
    if (this.beard) {
      const h = this.hair
      const b = beardPath(this.beard.kind, h.jaw, h.tip, h.sway)
      this.beard.body.setAttribute("d", b.body)
      this.beard.strands.setAttribute("d", b.strands)
      this.beard.tache.forEach((t, i) => t.setAttribute("transform", `translate(${f(mdx)} ${f(h.tache)}) rotate(${f((i ? -1 : 1) * h.curl)})`))
    }
  }
}

/** The faceless painting, and the layer drawn over the face when the character has one (hair, a hat rim). */
export function livePictures(id: AssistantId): { face: string; front: string | null } {
  const dir = `/add-book/assistants/${id}`
  return { face: `${dir}/hello-face.webp`, front: LIVE[id].front ? `${dir}/hello-front.webp` : null }
}
