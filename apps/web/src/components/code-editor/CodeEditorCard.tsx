import { Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@rakazo/chat-ui/web";
import type { CodeEditorBlock, CodeEditorLanguage, RunCodeResult } from "@rakazo/contracts";
import {
  CODE_EDITOR_LANGUAGES,
  CODE_RUN_TIMEOUT_SECONDS,
  RUNNABLE_CODE_EDITOR_LANGUAGES,
} from "@rakazo/contracts";
import { newClientId } from "@rakazo/core";
import { Button, OptionSelect, Spinner } from "@rakazo/ui-web";
import { Check, Copy, Play, RotateCcw, Send, X } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { codeEditorMessage } from "../../lib/code-editor/code-editor-message";
import { readCodeEdit, writeCodeEdit } from "../../lib/code-editor/code-editor-storage";
import { useCopyText } from "../../lib/copy-text";
import { useSave } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { BuiCard } from "../ai/primitives";

// CodeMirror is only downloaded once a card is on screen, keeping it out of the app's first load.
const CodeMirrorEditor = lazy(() => import("./CodeMirrorEditor"));

/** Language names as programmers write them; only "Plain text" is a word to translate. */
const LANGUAGE_NAMES: Record<Exclude<CodeEditorLanguage, "plaintext">, string> = {
  python: "Python",
  javascript: "JavaScript",
  typescript: "TypeScript",
  java: "Java",
  c: "C",
  cpp: "C++",
  sql: "SQL",
  html: "HTML",
};

type RanResult = Extract<RunCodeResult, { status: "ran" }>;
/** Where "Send to tutor" posts: the bot's own chat, or the group the card is in. */
export type CodeEditorSendTarget = { botId: string } | { groupId: string };

/**
 * A code editor card: a bot posts one with its code_editor tool, or the person opens one from the
 * composer (`draft`). They edit the code, run it on the bot's computer, and send it back as a
 * message. Edits are kept on this device under `storageKey`, so they survive a reload.
 */
export function CodeEditorCard({
  block,
  storageKey,
  runBotId,
  sendTarget,
  draft = false,
  onSent,
  onClose,
}: {
  block: CodeEditorBlock;
  storageKey: string;
  /** The bot whose computer runs the code; without one the card has no Run. */
  runBotId?: string;
  sendTarget: CodeEditorSendTarget;
  /** An editor the person opened: they choose its language, and it closes once sent. */
  draft?: boolean;
  onSent?: () => void;
  onClose?: () => void;
}) {
  const { t } = useLingui();
  const [edit, setEdit] = useState(() => readCodeEdit(storageKey));
  const code = edit?.code ?? block.code;
  const language = edit?.language ?? block.language;
  // The last run and the code it ran, so a send only includes output that matches the code.
  const [lastRun, setLastRun] = useState<{ code: string; result: RunCodeResult } | null>(null);
  const [copied, copy] = useCopyText();
  const languageName = (value: CodeEditorLanguage) =>
    value === "plaintext" ? t`Plain text` : LANGUAGE_NAMES[value];

  const saveEdit = (next: { code: string; language: CodeEditorLanguage }) => {
    // Back to the starting code means nothing to keep.
    const unchanged = next.code === block.code && next.language === block.language;
    const saved = unchanged ? null : next;
    writeCodeEdit(storageKey, saved);
    setEdit(saved);
  };

  const run = useSave({
    save: (input: { botId: string; language: CodeEditorLanguage; code: string }, rpc) =>
      rpc.computer.runCode(input),
    onSaved: (result, input) => setLastRun({ code: input.code, result }),
  });
  const send = useSave({
    save: (text: string, rpc) =>
      rpc.threads.send({ ...sendTarget, clientNonce: newClientId(), text }),
    onSaved: () => {
      if (draft) writeCodeEdit(storageKey, null);
      onSent?.();
    },
  });

  const lastRan: { code: string; result: RanResult } | null =
    lastRun?.result.status === "ran" ? { code: lastRun.code, result: lastRun.result } : null;
  const sendCode = () =>
    send.run(
      codeEditorMessage(
        { title: block.title, language, code, lastRun: lastRan },
        {
          intro: (title) => t`My code for "${title}":`,
          output: t`Output`,
          errors: t`Errors`,
          exitCode: (exitCode) => t`exit code ${exitCode}`,
          timedOut: t`stopped after ${CODE_RUN_TIMEOUT_SECONDS} seconds`,
          truncated: t`cut short`,
        },
      ),
    );
  const runnable = RUNNABLE_CODE_EDITOR_LANGUAGES.has(language);
  const sendInstead = t`Send it to your tutor instead.`;

  return (
    <BuiCard
      data-testid="code-editor-card"
      className="grid w-[640px] max-w-full min-w-0 gap-2.5 px-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-2">
        <div dir="auto" className="min-w-0 flex-1 truncate font-medium text-body-lg">
          {block.title || <Trans>Code editor</Trans>}
        </div>
        {draft ? (
          <OptionSelect
            size="sm"
            className="w-auto min-w-28 shrink-0"
            aria-label={t`Language`}
            value={language}
            options={CODE_EDITOR_LANGUAGES.map((value) => ({ value, label: languageName(value) }))}
            onValueChange={(next) => saveEdit({ code, language: next })}
          />
        ) : (
          <span className="shrink-0 text-label text-muted-foreground">
            {languageName(language)}
          </span>
        )}
        {onClose ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Close code editor`}
            onClick={onClose}
            className="text-muted-foreground"
          >
            <X />
          </Button>
        ) : null}
      </div>
      {block.instructions ? (
        <div dir="auto" className="text-body text-foreground/90">
          <ChatMarkdown>{block.instructions}</ChatMarkdown>
        </div>
      ) : null}
      <div className="min-w-0 overflow-hidden rounded-lg border border-border">
        <Suspense
          fallback={
            <pre className="min-h-28 overflow-auto px-3 py-2 font-mono text-body-sm">{code}</pre>
          }
        >
          <CodeMirrorEditor
            value={code}
            language={language}
            label={t`${languageName(language)} code`}
            onChange={(next) => saveEdit({ code: next, language })}
          />
        </Suspense>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {runBotId && runnable ? (
          <Button
            size="sm"
            disabled={run.pending}
            onClick={() => run.run({ botId: runBotId, language, code })}
          >
            {run.pending ? <Spinner /> : <Play />}
            <Trans>Run</Trans>
          </Button>
        ) : null}
        <Button
          size="sm"
          variant={runBotId && runnable ? "outline" : "default"}
          disabled={send.pending || !code.trim()}
          onClick={sendCode}
        >
          {send.pending ? <Spinner /> : <Send />}
          <Trans>Send to tutor</Trans>
        </Button>
        <div className="flex-1" />
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={copied ? t`Copied` : t`Copy code`}
          onClick={() => copy(code)}
          className="text-muted-foreground"
        >
          {copied ? <Check /> : <Copy />}
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t`Reset to the starting code`}
          disabled={code === block.code && language === block.language}
          onClick={() => {
            saveEdit({ code: block.code, language: block.language });
            setLastRun(null);
          }}
          className="text-muted-foreground"
        >
          <RotateCcw />
        </Button>
      </div>
      {!runnable && runBotId ? (
        <p className="text-body-sm text-muted-foreground">
          {t`${languageName(language)} can't be run here.`} {sendInstead}
        </p>
      ) : null}
      {run.error ? (
        <p role="alert" className="text-body-sm text-destructive">
          {errorText(run.error, t`Could not run the code.`)}
        </p>
      ) : lastRun ? (
        <RunOutput result={lastRun.result} sendInstead={sendInstead} />
      ) : null}
      {send.error ? (
        <p role="alert" className="text-body-sm text-destructive">
          {errorText(send.error, t`Could not send the code.`)}
        </p>
      ) : null}
    </BuiCard>
  );
}

/** What the last run printed, or why it could not run. */
function RunOutput({ result, sendInstead }: { result: RunCodeResult; sendInstead: string }) {
  const { t } = useLingui();
  if (result.status !== "ran") {
    const reason =
      result.status === "no_computer"
        ? t`This bot has no computer to run code on.`
        : result.status === "missing_runtime"
          ? t`${result.runtime} isn't installed on the bot's computer, so this code can't run there.`
          : result.status === "unsupported_computer"
            ? t`This bot's computer can't run code from the editor.`
            : result.status === "unavailable"
              ? t`The bot's computer couldn't be started.`
              : t`This code can't be run here.`;
    return (
      <p role="status" className="text-body-sm text-muted-foreground">
        {reason} {sendInstead}
      </p>
    );
  }
  const seconds = (result.durationMs / 1000).toFixed(2);
  return (
    <div data-testid="code-run-output" role="status" className="grid gap-1.5">
      <div className="flex flex-wrap gap-x-3 text-label text-muted-foreground">
        {result.timedOut ? (
          <span className="text-warning">
            {t`Stopped after ${CODE_RUN_TIMEOUT_SECONDS} seconds`}
          </span>
        ) : result.exitCode === null ? null : (
          <span className={result.exitCode === 0 ? undefined : "text-destructive"}>
            {t`Exit code ${result.exitCode}`}
          </span>
        )}
        <span>{t`${seconds} s`}</span>
        {result.truncated ? <span>{t`Output cut short`}</span> : null}
      </div>
      {result.stdout || result.stderr ? (
        <pre className="max-h-64 overflow-auto rounded-lg bg-muted px-3 py-2 font-mono text-body-sm whitespace-pre-wrap wrap-anywhere">
          {result.stdout}
          {result.stderr ? <span className="text-destructive">{result.stderr}</span> : null}
        </pre>
      ) : (
        <p className="text-body-sm text-muted-foreground">
          <Trans>No output.</Trans>
        </p>
      )}
    </div>
  );
}
