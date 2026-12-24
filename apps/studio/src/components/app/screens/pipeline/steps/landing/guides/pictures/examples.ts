/* eslint-disable lingui/no-unlocalized-strings -- made-up book content inside the drawings, as drawn: not the app speaking */

/** The example books inside the guide pictures. Only what a book would say; every word the app says is translated. */
export const EXAMPLE = {
  chart: { title: "Books read", years: "2021 – 2024", tip: "Read every day" },
  stamp: "SAMPLE",
  exercises: { pick: "Pick one", write: "Write" },
  quiz: { question: "A spider has:", answers: ["6 legs", "8 legs", "10 legs"] },
  mountain: {
    early: "A big mountain. The sun is out.",
    middle: "A tall mountain with snow on top. The sun shines and a cloud floats beside it.",
    advanced: "A steep, snow-capped peak rises between two lower hills, with shrubs in front and a single cloud on its right.",
    note: "The mountain is Kilimanjaro.",
    plain: "A tall mountain with snow on top.",
    named: ["Kilimanjaro", ", with snow on top."],
    alt: "A mountain with snow on top",
  },
  contents: [
    { heading: "Chapter 1. An introduction to where water comes from", title: "Where water comes from", page: 1 },
    { heading: "1.1 How the heat of the sun turns water into vapor", title: "How vapor is made", page: 4 },
    { heading: "Chapter 2. The many reasons why it rains", title: "Why it rains", page: 9 },
  ],
  simpler: {
    book: "Precipitation kept the pupils indoors.",
    plain: ["It ", "rained", ". Children stayed in."],
    change: "keep science words",
    changed: ["There was ", "precipitation", ". Children stayed in."],
  },
  glossary: {
    /** `{n}` is a word of `words`. */
    text: "After {0}, {2} rises. After {1}, {3} form. Rain falls on the {5} and fills the {4}.",
    /** `from`: the smallest amount that includes it (0 = Concise). */
    words: [
      { word: "evaporation", from: 0 },
      { word: "condensation", from: 0 },
      { word: "vapor", from: 1 },
      { word: "clouds", from: 1 },
      { word: "rivers", from: 2 },
      { word: "Andes", from: 2 },
    ],
    yours: "monsoon",
    names: ["Ana", "clouds", "Lucas"],
    note: "skip people's names.",
  },
  /** The same two words in the languages we can write them in; other languages get a drawn line. */
  sun: { pt: "O sol", en: "The sun", es: "El sol", fr: "Le soleil", it: "Il sole", de: "Die Sonne", uk: "Сонце", sq: "Dielli" } as Record<string, string>,
  distance: { before: "The road is ", number: "25 km", after: " long", off: "“25 km”", on: "“twenty-five kilometers”" },
  sign: { book: "ESCOLA", translated: "SCHOOL" },
  contrast: "Read me",
  hello: "Olá!",
}
