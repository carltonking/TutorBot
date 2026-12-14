import type { Bot, Group } from "@rakazo/contracts";
import { chatSnoozed, chatUserBubbleColors } from "@rakazo/core";
import type { RefObject } from "react";
import { useMemo, useRef } from "react";
import type { ChatTarget } from "../../lib/query/query";

/** The open lesson, if the chat on screen is one, and a ref that async work checks it against. */
export type ActiveLesson = { id: string | undefined; ref: RefObject<string | undefined> };

/** The chat the shell shows: the one the route names, or one to stand in for it. */
export function useActiveChat({
  botId,
  groupId,
  lessonId,
  startChat,
  bots,
  groups,
  now,
}: {
  botId: string | undefined;
  groupId: string | undefined;
  /** One of the route bot's lessons, opened instead of its own chat. */
  lessonId?: string;
  /** The chat reopened from cache when the shell started. */
  startChat: ChatTarget | undefined;
  bots: Bot[];
  groups: Group[];
  now: number;
}) {
  const inGroup = Boolean(groupId);
  // Until the route names the chat reopened from cache, that chat stands in for it.
  const routeChat = botId || groupId ? undefined : startChat;
  const active =
    inGroup || routeChat?.groupId
      ? undefined
      : (bots.find((b) => b.id === (botId ?? routeChat?.botId)) ??
        // With no chat named, open one that's in the list, not a snoozed one.
        bots.find((b) => !chatSnoozed(b, now)) ??
        bots[0]);
  const userBubble = useMemo(
    () => (active ? chatUserBubbleColors(active.color, active.id) : undefined),
    [active?.color, active?.id],
  );
  const activeGroup = groups.find((group) => group.id === groupId);
  // A lesson opens only with the tutor the route names, never on a stand-in bot.
  const activeLesson = !inGroup && active && active.id === botId ? lessonId : undefined;
  const lessonRef = useRef<string | undefined>(activeLesson);
  lessonRef.current = activeLesson;
  const lesson: ActiveLesson = { id: activeLesson, ref: lessonRef };
  const activeBotId = useRef<string | undefined>(inGroup ? undefined : active?.id);
  activeBotId.current = inGroup ? undefined : active?.id;
  const activeGroupId = useRef<string | undefined>(groupId);
  activeGroupId.current = groupId;
  return {
    inGroup,
    routeChat,
    active,
    activeGroup,
    activeBotId,
    activeGroupId,
    lesson,
    userBubble,
  };
}
