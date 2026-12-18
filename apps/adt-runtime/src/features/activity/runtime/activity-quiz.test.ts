// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { getDefaultStore } from "jotai"
import { initializeQuizActivity } from "./activity-quiz"
import {
  confettiTriggerAtom,
  skipEnabledAtom,
  submitEnabledAtom,
  submitStateAtom,
  submitVisibleAtom,
  validateHandlerAtom,
} from "../state/activity.atoms"
import { pagesAtom, currentSectionIdAtom } from "../../navigation/state/nav.atoms"
import { dockMenuValueAtom, sidebarOpenAtom } from "../../../shared/state/ui.atoms"

const store = getDefaultStore()

// initializeQuizActivity registers a document-level keydown listener (for the
// number-key shortcuts) that outlives DOM replacement. Capture the teardown so
// each test starts from a clean slate — matching the real lifecycle, which runs
// this cleanup on page unmount.
let cleanup: (() => void) | null = null

afterEach(() => {
  cleanup?.()
  cleanup = null
})

function setupStandaloneQuiz(): void {
  document.body.innerHTML = `
    <section data-section-type="activity_quiz" data-section-id="qz001"
             data-correct-answers='{"item-1":true,"item-2":false}'>
      <label class="activity-option" data-activity-item="item-1">
        <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
        <span>Option 1</span>
      </label>
      <label class="activity-option" data-activity-item="item-2">
        <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
        <span>Option 2</span>
      </label>
    </section>
  `
}

function setupMultipleChoice(): void {
  document.body.innerHTML = `
    <section data-section-type="activity_multiple_choice" data-section-id="pg002_sec001">
      <div class="questions grow space-y-4" role="group">
        <p>Which is correct?</p>
        <div class="option-container">
          <label class="activity-option">
            <input type="radio" name="q1" value="item-1" data-activity-item="item-1" class="sr-only" />
            <div data-id="text-1">Option 1</div>
            <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
          </label>
        </div>
        <div class="option-container">
          <label class="activity-option">
            <input type="radio" name="q1" value="item-2" data-activity-item="item-2" class="sr-only" />
            <div data-id="text-2">Option 2</div>
            <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
          </label>
        </div>
      </div>
    </section>
  `
  window.correctAnswers = { "item-1": true, "item-2": false }
}

beforeEach(() => {
  document.body.innerHTML = ""
  window.correctAnswers = undefined
  store.set(submitEnabledAtom, false)
  store.set(skipEnabledAtom, false)
  store.set(submitStateAtom, "submit")
  store.set(submitVisibleAtom, true)
  store.set(confettiTriggerAtom, 0)
  store.set(sidebarOpenAtom, false)
  store.set(dockMenuValueAtom, "")
  store.set(validateHandlerAtom, () => null)
})

describe("initializeQuizActivity — standalone activity_quiz", () => {
  beforeEach(() => {
    store.set(pagesAtom, [
      { section_id: "pg001_sec001", href: "pg001_sec001.html" },
      { section_id: "qz001", href: "qz001.html" },
      { section_id: "pg002_sec001", href: "pg002_sec001.html" },
      { section_id: "qz002", href: "qz002.html" },
    ])
    store.set(currentSectionIdAtom, "qz001")
  })

  it("hides the submit button (quizzes validate on click)", () => {
    setupStandaloneQuiz()
    cleanup = initializeQuizActivity()
    expect(store.get(submitVisibleAtom)).toBe(false)
  })

  it("validates immediately on click — no submit needed", () => {
    setupStandaloneQuiz()
    cleanup = initializeQuizActivity()

    const correct = document.querySelector<HTMLElement>(
      ".activity-option[data-activity-item='item-1']",
    )!
    correct.click()

    // Verdict is applied straight away, without a second (submit) click.
    expect(correct.classList.contains("bg-green-50")).toBe(true)
    expect(correct.getAttribute("aria-invalid")).toBe("false")
    // A correct answer celebrates.
    expect(store.get(confettiTriggerAtom)).toBe(1)
    // …and reveals the Next button (a next page exists in the manifest above).
    expect(store.get(submitVisibleAtom)).toBe(true)
    expect(store.get(submitStateAtom)).toBe("next")
    expect(store.get(submitEnabledAtom)).toBe(true)
  })

  it("uses blue for focus, then green or red for the answer verdict", () => {
    setupStandaloneQuiz()
    cleanup = initializeQuizActivity()

    const correct = document.querySelector<HTMLElement>(
      ".activity-option[data-activity-item='item-1']",
    )!
    correct.focus()
    expect(correct.style.outline).toContain("rgb(37, 99, 235)")

    correct.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    )
    expect(correct.style.borderColor).toBe("rgb(22, 163, 74)")
    expect(correct.style.outline).toContain("rgb(22, 163, 74)")

    const wrong = document.querySelector<HTMLElement>(
      ".activity-option[data-activity-item='item-2']",
    )!
    wrong.focus()
    expect(wrong.style.outline).toContain("rgb(37, 99, 235)")
    wrong.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }),
    )
    expect(wrong.style.borderColor).toBe("rgb(220, 38, 38)")
    expect(wrong.style.outline).toContain("rgb(220, 38, 38)")
  })

  it("marks a wrong pick as incorrect immediately (no confetti, no Next)", () => {
    setupStandaloneQuiz()
    cleanup = initializeQuizActivity()

    const wrong = document.querySelector<HTMLElement>(
      ".activity-option[data-activity-item='item-2']",
    )!
    wrong.click()

    expect(wrong.classList.contains("bg-red-50")).toBe(true)
    expect(wrong.getAttribute("aria-invalid")).toBe("true")
    expect(store.get(confettiTriggerAtom)).toBe(0)
    // No button on a wrong pick — the reader just picks again.
    expect(store.get(submitVisibleAtom)).toBe(false)
    expect(store.get(submitStateAtom)).toBe("submit")
  })

  it("shows a disabled Next after a correct answer on the last page", () => {
    store.set(currentSectionIdAtom, "qz002") // last page
    setupStandaloneQuiz()
    document.querySelector("section")!.setAttribute("data-section-id", "qz002")
    cleanup = initializeQuizActivity()

    document
      .querySelector<HTMLElement>(".activity-option[data-activity-item='item-1']")!
      .click()

    expect(store.get(submitVisibleAtom)).toBe(true)
    expect(store.get(submitStateAtom)).toBe("next")
    expect(store.get(submitEnabledAtom)).toBe(false) // nowhere to advance
  })

  it("lets the reader change their answer, updating the verdict and the Next button", () => {
    setupStandaloneQuiz()
    cleanup = initializeQuizActivity()

    const wrong = document.querySelector<HTMLElement>(
      ".activity-option[data-activity-item='item-2']",
    )!
    const correct = document.querySelector<HTMLElement>(
      ".activity-option[data-activity-item='item-1']",
    )!
    wrong.click()
    expect(wrong.classList.contains("bg-red-50")).toBe(true)
    expect(store.get(submitVisibleAtom)).toBe(false)

    correct.click()
    // The wrong option's verdict is cleared; the new pick is marked correct and
    // the Next button appears.
    expect(wrong.classList.contains("bg-red-50")).toBe(false)
    expect(correct.classList.contains("bg-green-50")).toBe(true)
    expect(store.get(submitVisibleAtom)).toBe(true)
    expect(store.get(submitStateAtom)).toBe("next")

    // Switching back to a wrong answer retracts the Next button.
    wrong.click()
    expect(correct.classList.contains("bg-green-50")).toBe(false)
    expect(wrong.classList.contains("bg-red-50")).toBe(true)
    expect(store.get(submitVisibleAtom)).toBe(false)
    expect(store.get(submitStateAtom)).toBe("submit")
  })

  it("answers via the number keys (1 → first option, 2 → second)", () => {
    setupStandaloneQuiz()
    cleanup = initializeQuizActivity()

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "2", bubbles: true }),
    )
    const second = document.querySelector<HTMLElement>(
      ".activity-option[data-activity-item='item-2']",
    )!
    expect(second.classList.contains("bg-red-50")).toBe(true)
    expect(store.get(submitVisibleAtom)).toBe(false)

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "1", bubbles: true }),
    )
    const first = document.querySelector<HTMLElement>(
      ".activity-option[data-activity-item='item-1']",
    )!
    expect(first.classList.contains("bg-green-50")).toBe(true)
    expect(store.get(confettiTriggerAtom)).toBe(1)
    expect(store.get(submitVisibleAtom)).toBe(true)
  })

  it("ignores number keys while a modal/popover overlays the quiz", () => {
    setupStandaloneQuiz()
    cleanup = initializeQuizActivity()

    // Simulate an open dialog (dock menu, settings, glossary popover, …).
    const modal = document.createElement("div")
    modal.setAttribute("role", "dialog")
    modal.setAttribute("data-state", "open")
    document.body.appendChild(modal)

    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "1", bubbles: true }),
    )

    const first = document.querySelector<HTMLElement>(
      ".activity-option[data-activity-item='item-1']",
    )!
    // The key was swallowed by the overlay guard — no answer registered.
    expect(first.classList.contains("bg-green-50")).toBe(false)
    expect(store.get(confettiTriggerAtom)).toBe(0)

    modal.remove()
  })
})

describe("initializeQuizActivity — embedded activity_multiple_choice", () => {
  beforeEach(() => {
    store.set(pagesAtom, [
      { section_id: "pg002_sec001", href: "pg002_sec001.html" },
      { section_id: "pg003_sec001", href: "pg003_sec001.html" },
    ])
    store.set(currentSectionIdAtom, "pg002_sec001")
  })

  it("reads correct answers from window.correctAnswers", () => {
    setupMultipleChoice()
    cleanup = initializeQuizActivity()

    document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-1']")!
      .closest<HTMLElement>(".activity-option")!
      .click()
    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("next")
  })

  it("treats a wrong pick as incorrect and stays in submit state", () => {
    setupMultipleChoice()
    cleanup = initializeQuizActivity()

    document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-2']")!
      .closest<HTMLElement>(".activity-option")!
      .click()
    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("submit")
  })

  it("post-correct, submit enables for the next sequential page (not the next quiz)", () => {
    setupMultipleChoice()
    cleanup = initializeQuizActivity()

    document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-1']")!
      .closest<HTMLElement>(".activity-option")!
      .click()
    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("next")
    // Next page exists in the page list above (pg003_sec001), so enabled.
    expect(store.get(submitEnabledAtom)).toBe(true)
  })

  it("applies a visible selection highlight on the picked option label", () => {
    setupMultipleChoice()
    cleanup = initializeQuizActivity()

    const opt1 = document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-1']")!
      .closest<HTMLElement>(".activity-option")!
    opt1.click()
    expect(opt1.getAttribute("data-mc-style-state") === "selected").toBe(true)

    // Switching to a different option moves the highlight, doesn't accumulate.
    const opt2 = document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-2']")!
      .closest<HTMLElement>(".activity-option")!
    opt2.click()
    expect(opt1.getAttribute("data-mc-style-state") === "selected").toBe(false)
    expect(opt2.getAttribute("data-mc-style-state") === "selected").toBe(true)
  })

  it("strips the selection highlight on validation and applies the correct/incorrect state class", () => {
    setupMultipleChoice()
    cleanup = initializeQuizActivity()

    const opt = document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-1']")!
      .closest<HTMLElement>(".activity-option")!
    opt.click()
    store.get(validateHandlerAtom)?.()
    expect(opt.getAttribute("data-mc-style-state") === "selected").toBe(false)
    expect(opt.getAttribute("data-mc-style-state") === "correct").toBe(true)
  })

  it("injects a status badge for correct/incorrect verdicts (non-color cue)", () => {
    setupMultipleChoice()
    cleanup = initializeQuizActivity()

    const correctOpt = document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-1']")!
      .closest<HTMLElement>(".activity-option")!
    correctOpt.click()
    store.get(validateHandlerAtom)?.()
    const badge = correctOpt.querySelector("[data-mc-status-badge]")
    expect(badge).not.toBeNull()
    expect(badge?.getAttribute("data-mc-status-badge")).toBe("correct")
    expect(badge?.querySelector(".fa-check")).not.toBeNull()
  })

  it("syncs selection state when the inner radio fires `change` (arrow-key navigation)", () => {
    setupMultipleChoice()
    cleanup = initializeQuizActivity()

    const radio2 = document.querySelector<HTMLInputElement>(
      "input[data-activity-item='item-2']",
    )!
    radio2.checked = true
    radio2.dispatchEvent(new Event("change", { bubbles: true }))

    const opt2 = radio2.closest<HTMLElement>(".activity-option")!
    expect(opt2.getAttribute("data-mc-style-state") === "selected").toBe(true)
    expect(store.get(submitEnabledAtom)).toBe(true)

    // Validation runs against the keyboard-selected option.
    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("submit") // item-2 is the wrong answer
  })

  it("keeps option labels tabbable without consuming the reader's arrow keys", () => {
    setupMultipleChoice()
    cleanup = initializeQuizActivity()

    const radio = document.querySelector<HTMLInputElement>(
      "input[data-activity-item='item-1']",
    )!
    const option = radio.closest<HTMLElement>(".activity-option")!

    expect(option.tabIndex).toBe(0)
    expect(radio.tabIndex).toBe(-1)

    option.focus()
    const arrow = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    })
    option.dispatchEvent(arrow)
    expect(arrow.defaultPrevented).toBe(false)
  })

  it("handles image-only option labels (no inner text)", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg002_sec010">
        <div role="group">
          <p>Pick the right image.</p>
          <label class="activity-option">
            <input type="radio" name="q1" value="item-1" data-activity-item="item-1" class="sr-only" />
            <img data-id="img-1" src="images/a.png" alt="A" style="width:100%" />
            <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
          </label>
          <label class="activity-option">
            <input type="radio" name="q1" value="item-2" data-activity-item="item-2" class="sr-only" />
            <img data-id="img-2" src="images/b.png" alt="B" style="width:100%" />
            <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
          </label>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true, "item-2": false }
    cleanup = initializeQuizActivity()

    const correctImgOpt = document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-1']")!
      .closest<HTMLElement>(".activity-option")!
    correctImgOpt.click()
    expect(correctImgOpt.getAttribute("data-mc-style-state") === "selected").toBe(true)

    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("next")
  })

  it("supports multiple question groups on a single page", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg002_sec020">
        <div role="group">
          <p>Question 1.</p>
          <div class="option-container">
            <label class="activity-option">
              <input type="radio" name="question-group-1" value="item-1" data-activity-item="item-1" class="sr-only" />
              <div data-id="text-1">Q1A</div>
              <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
            </label>
          </div>
          <div class="option-container">
            <label class="activity-option">
              <input type="radio" name="question-group-1" value="item-2" data-activity-item="item-2" class="sr-only" />
              <div data-id="text-2">Q1B</div>
              <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
            </label>
          </div>
        </div>
        <div role="group">
          <p>Question 2.</p>
          <div class="option-container">
            <label class="activity-option">
              <input type="radio" name="question-group-2" value="item-3" data-activity-item="item-3" class="sr-only" />
              <div data-id="text-3">Q2A</div>
              <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
            </label>
          </div>
          <div class="option-container">
            <label class="activity-option">
              <input type="radio" name="question-group-2" value="item-4" data-activity-item="item-4" class="sr-only" />
              <div data-id="text-4">Q2B</div>
              <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
            </label>
          </div>
        </div>
      </section>
    `
    // Q1A and Q2B are correct.
    window.correctAnswers = {
      "item-1": true,
      "item-2": false,
      "item-3": false,
      "item-4": true,
    }
    cleanup = initializeQuizActivity()

    const q1a = document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-1']")!
      .closest<HTMLElement>(".activity-option")!
    const q2b = document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-4']")!
      .closest<HTMLElement>(".activity-option")!

    // Picking in q1 should NOT clear q2 and vice versa.
    q1a.click()
    expect(q1a.getAttribute("data-mc-style-state") === "selected").toBe(true)
    q2b.click()
    expect(q1a.getAttribute("data-mc-style-state") === "selected").toBe(true) // still selected
    expect(q2b.getAttribute("data-mc-style-state") === "selected").toBe(true)
    expect(store.get(submitEnabledAtom)).toBe(true)

    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("next")
  })

  it("requires every group to be answered correctly before flipping to next", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg002_sec021">
        <div role="group">
          <label class="activity-option">
            <input type="radio" name="question-group-1" value="item-1" data-activity-item="item-1" class="sr-only" />
            <div data-id="text-1">Q1A</div>
            <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
          </label>
        </div>
        <div role="group">
          <label class="activity-option">
            <input type="radio" name="question-group-2" value="item-2" data-activity-item="item-2" class="sr-only" />
            <div data-id="text-2">Q2A (wrong)</div>
            <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
          </label>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true, "item-2": false }
    cleanup = initializeQuizActivity()

    // Answer q1 correctly, leave q2 unanswered — should stay in submit.
    document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-1']")!
      .closest<HTMLElement>(".activity-option")!
      .click()
    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("submit")

    // Now answer q2 (the only option, which is wrong) — still stays in submit.
    document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-2']")!
      .closest<HTMLElement>(".activity-option")!
      .click()
    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("submit")
  })

  it("handles option labels that mix an image and a text label", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg002_sec011">
        <div role="group">
          <p>Pick the right one.</p>
          <label class="activity-option">
            <input type="radio" name="q1" value="item-1" data-activity-item="item-1" class="sr-only" />
            <img data-id="img-1" src="images/a.png" alt="" style="width:100%" />
            <span data-id="text-1">Caption A</span>
            <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
          </label>
          <label class="activity-option">
            <input type="radio" name="q1" value="item-2" data-activity-item="item-2" class="sr-only" />
            <img data-id="img-2" src="images/b.png" alt="" style="width:100%" />
            <span data-id="text-2">Caption B</span>
            <div class="feedback-container hidden"><div><span class="feedback-icon"></span><span class="feedback-text"></span></div></div>
          </label>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": false, "item-2": true }
    cleanup = initializeQuizActivity()

    // Click on the image inside the label — should still register selection
    // on the parent .activity-option via event bubbling.
    const img = document.querySelector<HTMLImageElement>("img[data-id='img-2']")!
    img.closest<HTMLElement>(".activity-option")!.click()
    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("next")
  })

  it("falls back to structural detection when the LLM omits `.activity-option`", () => {
    // Mirrors pg006 sec 1: image-grid layout where the LLM drops the
    // activity-option class. The runtime should still pick up each <label>
    // that wraps a radio with data-activity-item.
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg006_sec001">
        <div role="group" aria-label="Question group 1">
          <div class="grid grid-cols-2 gap-4">
            <label class="relative flex items-center justify-center cursor-pointer">
              <input type="radio" name="question-group-1" value="item-1" data-activity-item="item-1" class="sr-only" />
              <img data-id="img-1" src="images/a.png" alt="A" style="width:60%" />
            </label>
            <label class="relative flex items-center justify-center cursor-pointer">
              <input type="radio" name="question-group-1" value="item-2" data-activity-item="item-2" class="sr-only" />
              <img data-id="img-2" src="images/b.png" alt="B" style="width:82%" />
            </label>
          </div>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": false, "item-2": true }
    cleanup = initializeQuizActivity()

    const winner = document
      .querySelector<HTMLInputElement>("input[data-activity-item='item-2']")!
      .closest<HTMLElement>("label")!
    winner.click()
    expect(store.get(submitEnabledAtom)).toBe(true)

    store.get(validateHandlerAtom)?.()
    expect(store.get(submitStateAtom)).toBe("next")
  })
})

// #1052: one exposed radio per option, one named radiogroup per question.
describe("initializeQuizActivity — radio semantics", () => {
  beforeEach(() => {
    store.set(pagesAtom, [
      { section_id: "qz001", href: "qz001.html" },
      { section_id: "pg002_sec001", href: "pg002_sec001.html" },
    ])
    store.set(currentSectionIdAtom, "qz001")
  })

  // Mirrors renderQuizHtml: a focusable label wrapping a native radio.
  function setupExportedQuiz(): void {
    document.body.innerHTML = `
      <section id="simple-main" data-section-type="activity_quiz" data-section-id="qz001"
               data-correct-answers='{"qz001_o0":true,"qz001_o1":false}'>
        <header><p id="qz001-question-label" data-id="qz001_que">Which one?</p></header>
        <div role="group" aria-labelledby="qz001-question-label">
          <label class="activity-option" data-activity-item="qz001_o0" tabindex="0">
            <input type="radio" name="qz001" value="qz001_o0" data-activity-item="qz001_o0"
                   class="sr-only" aria-labelledby="qz001_o0-option-label" />
            <span id="qz001_o0-option-label" class="option-text" data-id="qz001_o0">First</span>
            <div class="feedback-container hidden" aria-live="polite"><span class="feedback-text"></span></div>
          </label>
          <label class="activity-option" data-activity-item="qz001_o1" tabindex="0">
            <input type="radio" name="qz001" value="qz001_o1" data-activity-item="qz001_o1"
                   class="sr-only" aria-labelledby="qz001_o1-option-label" />
            <span id="qz001_o1-option-label" class="option-text" data-id="qz001_o1">Second</span>
            <div class="feedback-container hidden" aria-live="polite"><span class="feedback-text"></span></div>
          </label>
        </div>
      </section>
    `
  }

  it("exposes the option label as the only radio and hides the native one inside it", () => {
    setupExportedQuiz()
    cleanup = initializeQuizActivity()

    const options = Array.from(
      document.querySelectorAll<HTMLElement>(".activity-option"),
    )
    expect(options).toHaveLength(2)
    for (const option of options) {
      expect(option.getAttribute("role")).toBe("radio")
      expect(option.tabIndex).toBe(0)
      expect(option.getAttribute("aria-checked")).toBe("false")

      const radio = option.querySelector<HTMLInputElement>("input[type='radio']")!
      expect(radio.getAttribute("aria-hidden")).toBe("true")
      expect(radio.hasAttribute("inert")).toBe(true)
      expect(radio.tabIndex).toBe(-1)
    }
    // Nothing outside the options claims to be a radio.
    expect(document.querySelectorAll("[role='radio']")).toHaveLength(2)
  })

  it("keeps the native radio's identity and classes", () => {
    setupExportedQuiz()
    cleanup = initializeQuizActivity()

    const radio = document.querySelector<HTMLInputElement>("input[value='qz001_o1']")!
    expect(radio.name).toBe("qz001")
    expect(radio.getAttribute("data-activity-item")).toBe("qz001_o1")
    expect(radio.className).toBe("sr-only")
    expect(radio.closest(".activity-option")!.className).toBe("activity-option")
  })

  it("keeps aria-checked and the native radio in step with the selection", () => {
    setupExportedQuiz()
    cleanup = initializeQuizActivity()

    const [first, second] = Array.from(
      document.querySelectorAll<HTMLElement>(".activity-option"),
    )
    second.click()
    expect(second.getAttribute("aria-checked")).toBe("true")
    expect(first.getAttribute("aria-checked")).toBe("false")
    expect(second.querySelector<HTMLInputElement>("input")!.checked).toBe(true)

    first.click()
    expect(first.getAttribute("aria-checked")).toBe("true")
    expect(second.getAttribute("aria-checked")).toBe("false")
    expect(first.querySelector<HTMLInputElement>("input")!.checked).toBe(true)
    expect(second.querySelector<HTMLInputElement>("input")!.checked).toBe(false)
  })

  it("selects with Enter or Space on the focused option and announces the verdict", () => {
    setupExportedQuiz()
    cleanup = initializeQuizActivity()

    const [first, second] = Array.from(
      document.querySelectorAll<HTMLElement>(".activity-option"),
    )
    second.focus()
    second.dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }),
    )
    expect(second.getAttribute("aria-checked")).toBe("true")
    expect(second.getAttribute("aria-invalid")).toBe("true")
    const wrong = second.querySelector<HTMLElement>(".feedback-container")!
    expect(wrong.classList.contains("hidden")).toBe(false)
    expect(wrong.getAttribute("role")).toBe("alert")

    first.focus()
    first.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    )
    expect(first.getAttribute("aria-checked")).toBe("true")
    expect(first.getAttribute("aria-invalid")).toBe("false")
    expect(
      first.querySelector<HTMLElement>(".feedback-container")!.getAttribute("role"),
    ).toBe("status")
    expect(document.activeElement).toBe(first)
  })

  it("leaves the arrow keys to the reader's page turn while an option is focused", () => {
    setupExportedQuiz()
    cleanup = initializeQuizActivity()

    const option = document.querySelector<HTMLElement>(".activity-option")!
    option.focus()
    for (const key of ["ArrowLeft", "ArrowRight"]) {
      const arrow = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })
      option.dispatchEvent(arrow)
      expect(arrow.defaultPrevented).toBe(false)
    }
    expect(option.getAttribute("aria-checked")).toBe("false")
  })

  it("turns the quiz's own question group into the radiogroup and leaves the section alone", () => {
    setupExportedQuiz()
    cleanup = initializeQuizActivity()

    const section = document.querySelector<HTMLElement>("section")!
    expect(section.hasAttribute("role")).toBe(false)
    expect(section.hasAttribute("aria-label")).toBe(false)

    const radiogroups = document.querySelectorAll<HTMLElement>("[role='radiogroup']")
    expect(radiogroups).toHaveLength(1)
    expect(radiogroups[0].getAttribute("aria-labelledby")).toBe("qz001-question-label")
    expect(radiogroups[0].querySelectorAll("[role='radio']")).toHaveLength(2)
  })

  it("gives each question on a page its own radiogroup named by its question", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg002_sec020" role="article">
        <div role="group">
          <p data-id="text-q1">Question 1.</p>
          <label class="activity-option">
            <input type="radio" name="question-group-1" value="item-1" data-activity-item="item-1" class="sr-only" />
            <span data-id="text-1">Q1A</span>
          </label>
          <label class="activity-option">
            <input type="radio" name="question-group-1" value="item-2" data-activity-item="item-2" class="sr-only" />
            <span data-id="text-2">Q1B</span>
          </label>
        </div>
        <div role="group">
          <p data-id="text-q2">Question 2.</p>
          <label class="activity-option">
            <input type="radio" name="question-group-2" value="item-3" data-activity-item="item-3" class="sr-only" />
            <span data-id="text-3">Q2A</span>
          </label>
          <label class="activity-option">
            <input type="radio" name="question-group-2" value="item-4" data-activity-item="item-4" class="sr-only" />
            <span data-id="text-4">Q2B</span>
          </label>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true, "item-4": true }
    cleanup = initializeQuizActivity()

    const section = document.querySelector<HTMLElement>("section")!
    expect(section.getAttribute("role")).toBe("article")

    const radiogroups = Array.from(
      document.querySelectorAll<HTMLElement>("[role='radiogroup']"),
    )
    expect(radiogroups).toHaveLength(2)
    const names = radiogroups.map(
      (g) => document.getElementById(g.getAttribute("aria-labelledby")!)?.textContent,
    )
    expect(names).toEqual(["Question 1.", "Question 2."])
    for (const g of radiogroups) {
      expect(g.querySelectorAll("[role='radio']")).toHaveLength(2)
    }
  })

  it("keeps a name the page already gave the group", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg006_sec001">
        <div role="group" aria-label="Question group 1">
          <p data-id="text-q">Pick one.</p>
          <div class="grid">
            <label class="activity-option">
              <input type="radio" name="question-group-1" value="item-1" data-activity-item="item-1" class="sr-only" />
              <img data-id="img-1" src="images/a.png" alt="A" />
            </label>
            <label class="activity-option">
              <input type="radio" name="question-group-1" value="item-2" data-activity-item="item-2" class="sr-only" />
              <img data-id="img-2" src="images/b.png" alt="B" />
            </label>
          </div>
        </div>
      </section>
    `
    window.correctAnswers = { "item-2": true }
    cleanup = initializeQuizActivity()

    const radiogroups = document.querySelectorAll<HTMLElement>("[role='radiogroup']")
    expect(radiogroups).toHaveLength(1)
    expect(radiogroups[0].getAttribute("aria-label")).toBe("Question group 1")
    expect(radiogroups[0].hasAttribute("aria-labelledby")).toBe(false)
    expect(document.querySelectorAll("[role='group']")).toHaveLength(0)
  })

  it("falls back to a generic name when a group has no question text", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg007_sec001">
        <div class="grid">
          <label class="activity-option">
            <input type="radio" name="question-group-1" value="item-1" data-activity-item="item-1" class="sr-only" />
            <img data-id="img-1" src="images/a.png" alt="A" />
          </label>
          <label class="activity-option">
            <input type="radio" name="question-group-1" value="item-2" data-activity-item="item-2" class="sr-only" />
            <img data-id="img-2" src="images/b.png" alt="B" />
          </label>
        </div>
      </section>
    `
    window.correctAnswers = { "item-2": true }
    cleanup = initializeQuizActivity()

    const radiogroup = document.querySelector<HTMLElement>("[role='radiogroup']")!
    expect(radiogroup.classList.contains("grid")).toBe(true)
    expect(radiogroup.getAttribute("aria-label")).toBe("Answer options")
  })

  function mcOption(group: number, item: number, text: string): string {
    return `
      <label class="activity-option">
        <input type="radio" name="question-group-${group}" value="item-${item}"
               data-activity-item="item-${item}" class="sr-only" aria-label="Option" />
        <span data-id="text-${item}">${text}</span>
      </label>`
  }

  function radiogroupNames(): Array<string | null | undefined> {
    return Array.from(
      document.querySelectorAll<HTMLElement>("[role='radiogroup']"),
    ).map((g) =>
      g.hasAttribute("aria-labelledby")
        ? document.getElementById(g.getAttribute("aria-labelledby")!)?.textContent
        : g.getAttribute("aria-label"),
    )
  }

  it("names each question by its own text when several share one declared group", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg008_sec001">
        <div class="questions" role="group">
          <p data-id="q1">Which animal can fly?</p>
          <div class="option-container">${mcOption(1, 1, "Bird")}${mcOption(1, 2, "Dog")}</div>
          <p data-id="q2">Which animal swims?</p>
          <div class="option-container">${mcOption(2, 3, "Fish")}${mcOption(2, 4, "Cat")}</div>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true, "item-3": true }
    cleanup = initializeQuizActivity()

    // The shared wrapper stays a plain group: one radiogroup over it would
    // merge both questions into a single set of answers.
    const wrapper = document.querySelector<HTMLElement>(".questions")!
    expect(wrapper.getAttribute("role")).toBe("group")

    const radiogroups = Array.from(
      document.querySelectorAll<HTMLElement>("[role='radiogroup']"),
    )
    expect(radiogroups).toHaveLength(2)
    for (const g of radiogroups) {
      expect(g.classList.contains("option-container")).toBe(true)
      expect(g.querySelectorAll("[role='radio']")).toHaveLength(2)
    }
    expect(radiogroupNames()).toEqual([
      "Which animal can fly?",
      "Which animal swims?",
    ])
  })

  it("names each question by its own text when nothing wraps the questions", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg008_sec002">
        <p data-id="q1">Which animal can fly?</p>
        <div class="option-container">${mcOption(1, 1, "Bird")}${mcOption(1, 2, "Dog")}</div>
        <p data-id="q2">Which animal swims?</p>
        <div class="option-container">${mcOption(2, 3, "Fish")}${mcOption(2, 4, "Cat")}</div>
      </section>
    `
    window.correctAnswers = { "item-1": true, "item-3": true }
    cleanup = initializeQuizActivity()

    expect(radiogroupNames()).toEqual([
      "Which animal can fly?",
      "Which animal swims?",
    ])
  })

  it("does not borrow a neighbouring group's text for a question that has none", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg008_sec003">
        <div role="group">
          <p data-id="q1">Which animal can fly?</p>
          ${mcOption(1, 1, "Bird")}${mcOption(1, 2, "Dog")}
        </div>
        <div role="group">
          ${mcOption(2, 3, "Fish")}${mcOption(2, 4, "Cat")}
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true, "item-3": true }
    cleanup = initializeQuizActivity()

    expect(radiogroupNames()).toEqual(["Which animal can fly?", "Answer options"])
  })

  function imageOption(item: number, alt: string, radioLabel: string): string {
    return `
      <label class="activity-option">
        <div><div class="option-letter">${item}</div></div>
        <div>
          <input type="radio" name="question-group-1" value="item-${item}"
                 data-activity-item="item-${item}" class="sr-only" aria-label="${radioLabel}" />
          <img data-id="img-${item}" src="images/${item}.png" alt="${alt}" />
          <div class="feedback-container hidden"><span class="feedback-text"></span></div>
        </div>
      </label>`
  }

  it("moves the radio's aria-label to an image-only option whose image has no description", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg009_sec001">
        <div role="group">
          <p data-id="q1">Which one is a fruit?</p>
          <div class="grid">
            ${imageOption(1, "", "Red apple")}
            ${imageOption(2, "", "Grey stone")}
          </div>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true }
    cleanup = initializeQuizActivity()

    const names = Array.from(
      document.querySelectorAll<HTMLElement>(".activity-option"),
    ).map((option) => option.getAttribute("aria-label"))
    expect(names).toEqual(["Red apple", "Grey stone"])
  })

  it("moves the radio's aria-label when the option marker has no class of its own", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg009_sec002">
        <div class="grid">
          <label class="activity-option">
            <div>1</div>
            <input type="radio" name="question-group-1" value="item-1"
                   data-activity-item="item-1" class="sr-only" aria-label="Red apple" />
            <img data-id="img-1" src="images/1.png" alt="" />
          </label>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true }
    cleanup = initializeQuizActivity()

    expect(
      document.querySelector<HTMLElement>(".activity-option")!.getAttribute("aria-label"),
    ).toBe("Red apple")
  })

  it("leaves options named by their own content alone", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg009_sec003">
        <div role="group">
          <p data-id="q1">Pick one.</p>
          <label class="activity-option">
            <div class="option-letter">1</div>
            <input type="radio" name="question-group-1" value="item-1"
                   data-activity-item="item-1" class="sr-only" aria-label="Option" />
            <div data-id="text-1">Bird</div>
          </label>
          <label class="activity-option">
            <div class="option-letter">2</div>
            <input type="radio" name="question-group-1" value="item-2"
                   data-activity-item="item-2" class="sr-only" aria-label="Option" />
            <div data-id="text-2">7</div>
          </label>
          ${imageOption(3, "A green pear", "Option 3")}
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true }
    cleanup = initializeQuizActivity()

    for (const option of Array.from(
      document.querySelectorAll<HTMLElement>(".activity-option"),
    )) {
      expect(option.hasAttribute("aria-label")).toBe(false)
    }
  })

  it("keeps a list of options a list and makes its parent the radiogroup", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg010_sec001">
        <div class="question">
          <p data-id="q1">Which animal can fly?</p>
          <ul>
            <li>${mcOption(1, 1, "Bird")}</li>
            <li>${mcOption(1, 2, "Dog")}</li>
          </ul>
        </div>
        <div class="question">
          <p data-id="q2">Which animal swims?</p>
          <ul>
            <li>${mcOption(2, 3, "Fish")}</li>
            <li>${mcOption(2, 4, "Cat")}</li>
          </ul>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true, "item-3": true }
    cleanup = initializeQuizActivity()

    for (const list of Array.from(document.querySelectorAll("ul"))) {
      expect(list.hasAttribute("role")).toBe(false)
      expect(list.parentElement!.getAttribute("role")).toBe("radiogroup")
    }
    expect(radiogroupNames()).toEqual([
      "Which animal can fly?",
      "Which animal swims?",
    ])
  })

  it("makes the list the radiogroup when its parent is the section", () => {
    document.body.innerHTML = `
      <section role="article" data-section-type="activity_multiple_choice" data-section-id="pg010_sec002">
        <p data-id="q1">Which animal can fly?</p>
        <ul>
          <li>${mcOption(1, 1, "Bird")}</li>
          <li>${mcOption(1, 2, "Dog")}</li>
        </ul>
      </section>
    `
    window.correctAnswers = { "item-1": true }
    cleanup = initializeQuizActivity()

    expect(document.querySelector("ul")!.getAttribute("role")).toBe("radiogroup")
    expect(document.querySelector("section")!.getAttribute("role")).toBe("article")
    expect(radiogroupNames()).toEqual(["Which animal can fly?"])
  })

  it("makes each list the radiogroup when their parent holds more than one question", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg010_sec003">
        <div class="questions">
          <p data-id="q1">Which animal can fly?</p>
          <ul>
            <li>${mcOption(1, 1, "Bird")}</li>
            <li>${mcOption(1, 2, "Dog")}</li>
          </ul>
          <p data-id="q2">Which animal swims?</p>
          <ul>
            <li>${mcOption(2, 3, "Fish")}</li>
            <li>${mcOption(2, 4, "Cat")}</li>
          </ul>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true, "item-3": true }
    cleanup = initializeQuizActivity()

    for (const list of Array.from(document.querySelectorAll("ul"))) {
      expect(list.getAttribute("role")).toBe("radiogroup")
    }
    expect(document.querySelector(".questions")!.hasAttribute("role")).toBe(false)
    expect(radiogroupNames()).toEqual([
      "Which animal can fly?",
      "Which animal swims?",
    ])
  })

  it("keeps a name the page already gave an option", () => {
    document.body.innerHTML = `
      <section data-section-type="activity_multiple_choice" data-section-id="pg009_sec004">
        <div role="group">
          <p data-id="q1">Which one is a fruit?</p>
          <label class="activity-option" aria-label="A shiny red apple">
            <div class="option-letter">1</div>
            <input type="radio" name="question-group-1" value="item-1"
                   data-activity-item="item-1" class="sr-only" aria-label="Red apple" />
            <img data-id="img-1" src="images/1.png" alt="" />
          </label>
          <label class="activity-option" aria-labelledby="stone-name">
            <div class="option-letter">2</div>
            <input type="radio" name="question-group-1" value="item-2"
                   data-activity-item="item-2" class="sr-only" aria-label="Grey stone" />
            <img data-id="img-2" src="images/2.png" alt="" />
          </label>
          <span id="stone-name" hidden>A smooth grey stone</span>
        </div>
      </section>
    `
    window.correctAnswers = { "item-1": true }
    cleanup = initializeQuizActivity()

    const [apple, stone] = Array.from(
      document.querySelectorAll<HTMLElement>(".activity-option"),
    )
    expect(apple.getAttribute("aria-label")).toBe("A shiny red apple")
    expect(stone.hasAttribute("aria-label")).toBe(false)
    expect(stone.getAttribute("aria-labelledby")).toBe("stone-name")
  })
})
