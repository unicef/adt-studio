import { expect, it } from "vitest";
import { JSDOM } from "jsdom";
import { configureKeyboardViewport } from "./keyboard-viewport";

it.each([
  ["", "width=device-width, initial-scale=1, interactive-widget=resizes-content"],
  ["width=device-width, initial-scale=1", "width=device-width, initial-scale=1, interactive-widget=resizes-content"],
  ["width=1200, height=900", "width=1200, height=900, interactive-widget=resizes-content"],
  ["width=device-width, maximum-scale=5, interactive-widget=resizes-visual", "width=device-width, maximum-scale=5, interactive-widget=resizes-content"],
])("configures keyboard resizing without changing existing viewport directives (%s)", (content, expected) => {
  const dom = new JSDOM("<head></head>");
  try {
    const doc = dom.window.document;
    if (content) {
      const viewport = doc.createElement("meta");
      viewport.name = "viewport";
      viewport.content = content;
      doc.head.appendChild(viewport);
    }
    configureKeyboardViewport(doc);
    configureKeyboardViewport(doc);
    expect(doc.querySelectorAll('meta[name="viewport"]')).toHaveLength(1);
    expect(doc.querySelector<HTMLMetaElement>('meta[name="viewport"]')!.content).toBe(expected);
  } finally {
    dom.window.close();
  }
});
