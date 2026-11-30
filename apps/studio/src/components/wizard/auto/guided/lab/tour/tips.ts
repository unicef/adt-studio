/* eslint-disable lingui/no-unlocalized-strings -- dev-only design lab, never shipped */
import { useSyncExternalStore } from "react"
import type { StepId } from "../../steps"

/** One first-time tip per place in the flow; each remembers on its own that it was seen. */
export type TipKey = "upload" | "check" | "other" | "setup"
export type Side = "below" | "above" | "right" | "left"
/** `target` is ringed; the tip sits by `anchor` (default: the target), so a tall item doesn't push it over the question. */
export type Stop = { target: string; anchor?: string; title: string; text: string; side: Side }

export const TIP_KEYS: TipKey[] = ["upload", "check", "other", "setup"]

export const TIPS: Record<TipKey, Stop[]> = {
  upload: [
    {
      target: "[data-tour='upload-steps']",
      title: "Three steps, a couple of minutes.",
      text: "I read your PDF, we pick its settings together, then I set the book up. Nothing is converted before the last step.",
      side: "below",
    },
    { target: "[data-tour='drop']", title: "Start here.", text: "Drop a PDF or choose a file. I check that it opens before we begin.", side: "above" },
  ],
  check: [
    { target: "[data-tour='reply']", anchor: "[data-tour='reply-says']", title: "I answer every question.", text: "My pick is in the bubble. If it fits your book, keep it and move on.", side: "below" },
    {
      target: "[data-tour='check-bar']",
      title: "Move on from here.",
      text: "Looks right keeps my answer. Back and Skip to the end are always here, and nothing is saved until Set up book.",
      side: "above",
    },
  ],
  other: [{ target: "[data-tour='other-options']", title: "Not quite right?", text: "Other options lists every answer, with what each one means for your book.", side: "below" }],
  setup: [{ target: "[data-tour='open-book']", title: "Your book is ready.", text: "Open it to follow the conversion and review each page. Most settings can still change in the editor.", side: "right" }],
}

/** The tips that belong to each step (Check has a second one, for Other options). */
export const STEP_TIPS: Record<StepId, TipKey[]> = { upload: ["upload"], reading: [], check: ["check", "other"], create: ["setup"] }

const KEY = (k: TipKey) => `add-book:tip-seen:${k}`
const EVENT = "lab:tips"

function read(): string {
  try {
    return TIP_KEYS.filter((k) => localStorage.getItem(KEY(k)) === "1").join(",")
  } catch {
    return ""
  }
}
const emit = () => window.dispatchEvent(new Event(EVENT))

export function markSeen(...keys: TipKey[]) {
  try {
    for (const k of keys) localStorage.setItem(KEY(k), "1")
  } catch {
    /* storage blocked: shows again next time */
  }
  emit()
}

export function forget(...keys: TipKey[]) {
  try {
    for (const k of keys.length ? keys : TIP_KEYS) localStorage.removeItem(KEY(k))
    // The old first-run tour's flag goes too, so "Reset tips" also brings that back under tour=now.
    if (!keys.length) localStorage.removeItem("add-book:tour-seen")
  } catch {
    /* nothing kept */
  }
  emit()
}

function subscribe(fn: () => void) {
  window.addEventListener(EVENT, fn)
  window.addEventListener("storage", fn)
  return () => {
    window.removeEventListener(EVENT, fn)
    window.removeEventListener("storage", fn)
  }
}

/** The tips already seen in this browser. */
export function useSeen(): ReadonlySet<TipKey> {
  const raw = useSyncExternalStore(subscribe, read, () => "")
  return new Set(raw ? (raw.split(",") as TipKey[]) : [])
}

/** The step on screen, published by the tips layer so "Take the tour again" knows what to replay. */
let currentStep: StepId = "upload"
export const setCurrentStep = (s: StepId) => {
  currentStep = s
}
export const replayCurrent = () => forget(...STEP_TIPS[currentStep])

/**
 * Which reply bubble carries the tip line (variant "reply"): the first one mounted on the page.
 * Several bubbles can be on one Check screen; only one may speak.
 */
const slots: number[] = []
let nextSlot = 1
const slotSubs = new Set<() => void>()
export function claimSlot(): { id: number; release: () => void } {
  const id = nextSlot++
  slots.push(id)
  for (const f of slotSubs) f()
  const release = () => {
    const i = slots.indexOf(id)
    if (i >= 0) slots.splice(i, 1)
    for (const f of slotSubs) f()
  }
  return { id, release }
}
export function useSlotOwner(): number | null {
  return useSyncExternalStore(
    (f) => {
      slotSubs.add(f)
      return () => slotSubs.delete(f)
    },
    () => slots[0] ?? null,
    () => null,
  )
}

/** The tip the layer is showing now (variant "reply" reads it inside the bubble). */
export type Active = { key: TipKey; stop: number } | null
let active: Active = null
const activeSubs = new Set<() => void>()
export function setActive(next: Active) {
  if (active?.key === next?.key && active?.stop === next?.stop) return
  active = next
  for (const f of activeSubs) f()
}
export function useActive(): Active {
  return useSyncExternalStore(
    (f) => {
      activeSubs.add(f)
      return () => activeSubs.delete(f)
    },
    () => active,
    () => null,
  )
}
