import { i18n } from "@lingui/core";
import { Trans, useLingui } from "@lingui/react/macro";
import type { MessageReaction, ThreadMessage } from "@rakazo/contracts";
import { canReactToThreadMessage, MESSAGE_REACTIONS } from "@rakazo/contracts";
import { canMarkMessageUnread, copyableMessageText, formatTimeSeparator } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  CopyTextFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useCopyText,
} from "@rakazo/ui-web";
import {
  Check,
  CircleHelp,
  Copy,
  MessageSquareDot,
  MoreHorizontal,
  Reply,
  Square,
  Volume2,
} from "lucide-react";
import { useState } from "react";
import { MessageHoverMetadata } from "../../../components/messages/MessageHoverMetadata";
import { isPendingSendMessage } from "../../../lib/composer/pending-send";

export function MessageHoverActions({
  message,
  side,
  speakerName,
  onReply,
  onMarkUnread,
  markedUnread = false,
  onReact,
  onExplain,
  speech,
}: {
  message: ThreadMessage;
  side: "start" | "end";
  /** Names whose message this is, when the chat names speakers. */
  speakerName?: string;
  onReply: (message: ThreadMessage) => void;
  onMarkUnread: (message: ThreadMessage) => void;
  markedUnread?: boolean;
  onReact: (message: ThreadMessage, reaction: MessageReaction) => Promise<void>;
  /** Asks the tutor to explain this message; given only on a course tutor's messages. */
  onExplain?: (text: string) => Promise<void>;
  speech?: { speaking: boolean; disabled: boolean; onSpeak: () => void };
}) {
  const { t } = useLingui();
  const [copiedNow, copy, copyFailed, resetCopy, copyFailedText] = useCopyText();
  // The text the last successful copy put on the clipboard: a message that changes during the
  // confirmation no longer shows as copied.
  const [copiedText, setCopiedText] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);

  // Streaming progress bubbles keep hover free for selection / stop clicks.
  if (message.id.startsWith("progress:")) return null;
  // A send the server has not confirmed has no stored message to act on yet.
  if (isPendingSendMessage(message)) return null;

  const when = formatTimeSeparator(message.createdAt, i18n.locale || "en", {
    today: t`Today`,
    yesterday: t`Yesterday`,
  });
  let groupLabel = t`Message actions`;
  if (speakerName && when) groupLabel = t`Message actions, ${speakerName}, ${when}`;
  else if (speakerName) groupLabel = t`Message actions, ${speakerName}`;
  else if (when) groupLabel = t`Message actions, ${when}`;
  const copied = copiedNow && copiedText === copyableMessageText(message);

  function copyMessage() {
    const text = copyableMessageText(message);
    if (!text) return;
    void copy(text).then((ok) => {
      if (ok) setCopiedText(text);
    });
  }

  const iconButtonClass =
    "grid h-11 w-11 place-items-center text-muted-foreground transition-colors hover:text-foreground [@media(hover:hover)_and_(pointer:fine)]:h-7 [@media(hover:hover)_and_(pointer:fine)]:w-7";

  return (
    <MessageHoverMetadata pinned={moreOpen || copied || Boolean(speech?.speaking)} side={side}>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset brings form styling the rail does not want */}
      <div
        data-testid="message-hover-actions"
        role="group"
        aria-label={groupLabel}
        className="flex items-center gap-0.5"
      >
        {speech?.speaking ? (
          <button
            type="button"
            aria-label={t`Stop reading aloud`}
            onClick={speech.onSpeak}
            className={iconButtonClass}
          >
            <Square size={13} strokeWidth={1.7} />
          </button>
        ) : null}
        <button
          type="button"
          aria-label={t`Reply`}
          onClick={() => onReply(message)}
          className={iconButtonClass}
        >
          <Reply size={15} strokeWidth={1.7} />
        </button>
        {copyableMessageText(message) ? (
          <button
            type="button"
            aria-label={t`Copy`}
            onClick={copyMessage}
            className={iconButtonClass}
          >
            {copied ? <Check size={15} strokeWidth={1.7} /> : <Copy size={15} strokeWidth={1.7} />}
          </button>
        ) : null}
        {onExplain && copyableMessageText(message) ? (
          <button
            type="button"
            aria-label={t`Explain this`}
            onClick={() => void bestEffort("ask the tutor to explain", onExplain(t`Explain this`))}
            className={iconButtonClass}
          >
            <CircleHelp size={15} strokeWidth={1.7} />
          </button>
        ) : null}
        <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
          <DropdownMenuTrigger aria-label={t`More`} className={iconButtonClass}>
            <MoreHorizontal size={15} strokeWidth={1.7} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align={side === "end" ? "start" : "end"} className="w-auto">
            {canReactToThreadMessage(message) ? (
              // biome-ignore lint/a11y/useSemanticElements: a row of menu items, not form fields
              <div role="group" aria-label={t`Reactions`} className="flex gap-0.5 pb-1">
                {MESSAGE_REACTIONS.map((emoji) => (
                  <DropdownMenuItem
                    key={emoji}
                    aria-label={emoji}
                    className="grid size-9 place-items-center p-0 text-heading2"
                    onClick={() => {
                      setMoreOpen(false);
                      void onReact(message, emoji);
                    }}
                  >
                    {emoji}
                  </DropdownMenuItem>
                ))}
              </div>
            ) : null}
            {canMarkMessageUnread(message) && !markedUnread ? (
              <DropdownMenuItem
                onClick={() => {
                  setMoreOpen(false);
                  onMarkUnread(message);
                }}
              >
                <MessageSquareDot size={14} strokeWidth={1.7} />
                <Trans>Mark as unread</Trans>
              </DropdownMenuItem>
            ) : null}
            {speech && !speech.speaking ? (
              <DropdownMenuItem
                disabled={speech.disabled}
                onClick={() => {
                  setMoreOpen(false);
                  speech.onSpeak();
                }}
              >
                <Volume2 size={14} strokeWidth={1.7} />
                <Trans>Read aloud</Trans>
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        <span role="status" className="sr-only">
          {copied ? t`Copied` : null}
        </span>
      </div>
      <CopyTextFallback
        open={copyFailed}
        onOpenChange={resetCopy}
        text={copyFailedText}
        label={t`Copy`}
      />
    </MessageHoverMetadata>
  );
}
