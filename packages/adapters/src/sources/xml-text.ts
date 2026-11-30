const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

export function decodeXmlText(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith("#")) {
      const code =
        entity[1]?.toLowerCase() === "x"
          ? Number.parseInt(entity.slice(2), 16)
          : Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    }
    return ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/** Text of each paragraph (`paragraphTag`) from the runs (`runTag`) inside it, one line each. */
export function xmlParagraphs(xml: string, paragraphTag: string, runTag: string): string[] {
  const paragraphs = xml.match(new RegExp(`<${paragraphTag}[ >][\\s\\S]*?</${paragraphTag}>`, "g"));
  const run = new RegExp(
    `<${runTag}(?: [^>]*)?>([^<]*)</${runTag}>|<(?:w:tab|w:br)\\b[^>]*/>`,
    "g",
  );
  return (paragraphs ?? []).map((paragraph) =>
    [...paragraph.matchAll(run)]
      .map((match) => (match[1] === undefined ? " " : decodeXmlText(match[1])))
      .join(""),
  );
}
