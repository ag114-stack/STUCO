// Shared by the event-count generator and the drift test.

export const EVENT_COUNT_START = "<!-- generated:event-count -->";
export const EVENT_COUNT_END = "<!-- /generated:event-count -->";

/** The text between the generated-count markers, or undefined when the markers are missing. */
export function readGeneratedEventCount(markdown: string): string | undefined {
  const start = markdown.indexOf(EVENT_COUNT_START);
  const end = markdown.indexOf(EVENT_COUNT_END, start);
  if (start === -1 || end === -1) return undefined;
  return markdown.slice(start + EVENT_COUNT_START.length, end);
}

/** Replaces the text between the markers. Throws when the markers are missing. */
export function replaceGeneratedEventCount(markdown: string, sentence: string): string {
  const start = markdown.indexOf(EVENT_COUNT_START);
  const end = markdown.indexOf(EVENT_COUNT_END, start);
  if (start === -1 || end === -1) throw new Error("generated:event-count markers not found");
  return markdown.slice(0, start + EVENT_COUNT_START.length) + sentence + markdown.slice(end);
}
