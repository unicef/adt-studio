import { expect, it, vi } from "vitest"

vi.mock("@lingui/react/macro", () => ({ Trans: () => null }))
const { drawnPages } = await import("./extract")
const { oftenRows } = await import("./quizzes")

const numbers = (range: [number, number], total: number) => drawnPages(range, total).map((page) => page.n)

it("draws the start and the end of a long range, with the pages next to it that are skipped", () => {
  expect(numbers([1, 20], 20)).toEqual([1, 2, 3, 18, 19, 20])
  expect(numbers([5, 15], 20)).toEqual([4, 5, 6, 14, 15, 16])
})
it("draws six pages in a row around a short range", () => {
  expect(numbers([4, 5], 20)).toEqual([3, 4, 5, 6, 7, 8])
  expect(numbers([20, 20], 20)).toEqual([15, 16, 17, 18, 19, 20])
})
it.each([1, 2, 3, 4, 6])("draws no page a book of %i doesn't have", (total) => {
  expect(numbers([1, total], total)).toEqual(Array.from({ length: total }, (_, index) => index + 1))
})

it("puts a quiz after each group of pages", () => {
  expect(oftenRows(3, 20)).toEqual([[1, 2, 3, "quiz"], [4, 5, 6, "quiz"]])
  expect(oftenRows(1, 20)).toEqual([[1, "quiz", 2, "quiz"], [3, "quiz", 4, "quiz"]])
  expect(oftenRows(8, 20)).toEqual([[1, 2, "gap", 8, "quiz"], [9, 10, "gap", 16, "quiz"]])
})
it("stops at the book's last page", () => {
  expect(oftenRows(20, 20)).toEqual([[1, 2, "gap", 20, "quiz"]])
  expect(oftenRows(4, 6)).toEqual([[1, 2, "gap", 4, "quiz"], [5, 6, "quiz"]])
  expect(oftenRows(1, 2)).toEqual([[1, "quiz", 2, "quiz"]])
  expect(oftenRows(1, 3)).toEqual([[1, "quiz", 2, "quiz"], [3, "quiz"]])
  expect(oftenRows(1, 1)).toEqual([[1, "quiz"]])
})
