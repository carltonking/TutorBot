// @vitest-environment jsdom

import { darkTokens } from "@rakazo/ui-tokens";
import mermaid from "mermaid";
import { expect, it } from "vitest";
import { chatMermaidConfig } from "./mermaid";

it("keeps the real Mermaid config strict despite hostile init directives", async () => {
  mermaid.initialize(chatMermaidConfig(darkTokens, "dark"));
  await mermaid.parse(`%%{init: {"securityLevel":"loose","htmlLabels":true,"flowchart":{"htmlLabels":true},"secure":[]}}%%
graph LR
  A --> B`);
  const config = mermaid.mermaidAPI.getConfig();
  expect(config.securityLevel).toBe("strict");
  expect(config.htmlLabels).toBe(false);
  expect(config.flowchart?.htmlLabels).toBe(false);
  expect(config.secure).toContain("htmlLabels");
});

it("keeps CSS from a diagram's init directive out of the page", async () => {
  mermaid.initialize(chatMermaidConfig(darkTokens, "dark"));
  const css = "background:url(https://example.test/a.png)";
  await mermaid.parse(`%%{init: {"themeCSS":"${css}","fontFamily":"${css}","altFontFamily":"${css}"}}%%
graph LR
  A --> B`);
  expect(JSON.stringify(mermaid.mermaidAPI.getConfig())).not.toContain("example.test");
});

// The chat sets no allowlist of diagram types, so every type a tutor draws with must parse under
// the strict config. One short example per teaching type.
const teachingDiagrams: Record<string, string> = {
  flowchart: "flowchart TD\n  A{Is n 0?} -->|yes| B[Return 1]\n  A -->|no| C[n times f of n-1]",
  sequence: "sequenceDiagram\n  Client->>Server: Request\n  Server-->>Client: Response",
  class: "classDiagram\n  class Animal {\n    +name: string\n    +speak()\n  }\n  Animal <|-- Dog",
  state: "stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running: start\n  Running --> [*]",
  er: "erDiagram\n  STUDENT ||--o{ ENROLLMENT : has\n  COURSE ||--o{ ENROLLMENT : includes",
  gantt:
    "gantt\n  title Study plan\n  dateFormat YYYY-MM-DD\n  section Unit 1\n  Read :a1, 2026-01-01, 3d",
  timeline: "timeline\n  title Atomic models\n  1803 : Dalton\n  1897 : Thomson",
  mindmap: "mindmap\n  root((Cell))\n    Nucleus\n    Mitochondria",
  pie: 'pie title Energy sources\n  "Coal" : 40\n  "Solar" : 60',
  xychart:
    'xychart-beta\n  title "Sales"\n  x-axis [jan, feb, mar]\n  y-axis "Revenue" 0 --> 100\n  bar [10, 40, 80]',
  quadrant:
    "quadrantChart\n  title Priorities\n  x-axis Low effort --> High effort\n  y-axis Low value --> High value\n  quadrant-1 Do first\n  Task A: [0.3, 0.8]",
};

it.each(Object.entries(teachingDiagrams))(
  "parses a %s diagram under the strict config",
  async (_type, source) => {
    mermaid.initialize(chatMermaidConfig(darkTokens, "dark"));
    await expect(mermaid.parse(source)).resolves.toBeTruthy();
  },
);

it("keeps click handlers strict while a flowchart with a click line still parses", async () => {
  mermaid.initialize(chatMermaidConfig(darkTokens, "dark"));
  await mermaid.parse('flowchart LR\n  A --> B\n  click A call alert() "x"');
  expect(mermaid.mermaidAPI.getConfig().securityLevel).toBe("strict");
});
