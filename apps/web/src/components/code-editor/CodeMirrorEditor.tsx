import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { Compartment, EditorState } from "@codemirror/state";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import type { CodeEditorLanguage } from "@rakazo/contracts";
import { bestEffort } from "@rakazo/logging/best-effort";
import { useEffect, useRef } from "react";

/**
 * The code editor itself, built on CodeMirror. It is bundled with the app (never fetched from a
 * CDN), so it works offline in the desktop app, and it is loaded only when a card first shows.
 */

/** Each language's grammar loads on first use, so a Python card never downloads the SQL one. */
const LANGUAGES: Record<CodeEditorLanguage, () => Promise<Extension>> = {
  python: async () => (await import("@codemirror/lang-python")).python(),
  javascript: async () => (await import("@codemirror/lang-javascript")).javascript(),
  typescript: async () =>
    (await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
  java: async () => (await import("@codemirror/lang-java")).java(),
  c: async () => (await import("@codemirror/lang-cpp")).cpp(),
  cpp: async () => (await import("@codemirror/lang-cpp")).cpp(),
  sql: async () => (await import("@codemirror/lang-sql")).sql(),
  html: async () => (await import("@codemirror/lang-html")).html(),
  plaintext: async () => [],
};

/**
 * Colours come from the app's theme variables, so the editor follows light and dark mode with
 * the rest of the app. Syntax uses the few hues the theme has; everything else stays ink.
 */
const theme = EditorView.theme({
  "&": { color: "var(--foreground)", backgroundColor: "transparent", maxHeight: "24rem" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "1.6", overflow: "auto" },
  ".cm-content": { caretColor: "var(--foreground)", minHeight: "7rem", padding: "8px 0" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--faint-foreground)",
    border: "none",
  },
  ".cm-activeLine": { backgroundColor: "var(--accent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--muted-foreground)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "var(--input)" },
  ".cm-matchingBracket": { backgroundColor: "var(--input)", outline: "none" },
});

const highlight = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword, tags.tagName],
    color: "var(--link)",
  },
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: "var(--success)" },
  {
    tag: [tags.number, tags.bool, tags.null, tags.atom, tags.attributeName],
    color: "var(--warning)",
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment],
    color: "var(--faint-foreground)",
    fontStyle: "italic",
  },
  {
    tag: [
      tags.function(tags.variableName),
      tags.definition(tags.variableName),
      tags.typeName,
      tags.className,
    ],
    fontWeight: "500",
  },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: "var(--muted-foreground)" },
  { tag: tags.invalid, color: "var(--destructive)" },
]);

export default function CodeMirrorEditor({
  value,
  language,
  onChange,
  label,
}: {
  value: string;
  language: CodeEditorLanguage;
  onChange: (code: string) => void;
  /** The editor's accessible name. */
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const grammar = useRef(new Compartment());
  // The latest handler, read by the editor's listener so it never calls a stale one.
  const changed = useRef(onChange);
  changed.current = onChange;

  // The editor is created once; later value and language changes are applied by the effects below.
  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          indentUnit.of("    "),
          EditorState.tabSize.of(4),
          // Tab indents. Escape, then Tab, moves focus on, as in other code editors.
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          syntaxHighlighting(highlight),
          theme,
          grammar.current.of([]),
          EditorView.contentAttributes.of({ "aria-label": label }),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) changed.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
  }, []);

  // Reset (or any change from outside the editor) replaces the text; typing never gets here.
  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === value) return;
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    let current = true;
    // Offline before a grammar was ever loaded, the code still edits, just without colours.
    void bestEffort(
      "load code editor grammar",
      LANGUAGES[language]().then((extension) => {
        if (current) view.current?.dispatch({ effects: grammar.current.reconfigure(extension) });
      }),
    );
    return () => {
      current = false;
    };
  }, [language]);

  return <div ref={host} data-testid="code-editor-input" className="font-mono text-body-sm" />;
}
