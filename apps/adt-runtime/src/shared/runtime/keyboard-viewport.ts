export function configureKeyboardViewport(doc: Document): void {
  let viewport = doc.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!viewport) {
    viewport = doc.createElement("meta");
    viewport.name = "viewport";
    doc.head.appendChild(viewport);
  }
  const directives = (viewport.content || "width=device-width, initial-scale=1")
    .split(",")
    .map((directive) => directive.trim())
    .filter((directive) => directive && !/^interactive-widget\s*=/i.test(directive));
  viewport.content = [...directives, "interactive-widget=resizes-content"].join(", ");
}
