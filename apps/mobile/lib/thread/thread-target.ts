import { createContext, useContext } from "react";

/** The thread a request acts on: a group's, a bot's own chat, or one of the bot's lessons. */
export type ChatRpcTarget = { groupId: string } | { botId: string; lessonId?: string };

export function chatRpcTarget({
  botId,
  groupId,
  lessonId,
}: {
  botId?: string;
  groupId?: string;
  lessonId?: string;
}): ChatRpcTarget {
  if (groupId) return { groupId };
  return lessonId ? { botId: botId!, lessonId } : { botId: botId! };
}

/** The lesson the open chat shows, if any, for the cards that answer in it. */
export const ThreadLessonContext = createContext<string | undefined>(undefined);

export function useThreadLessonId() {
  return useContext(ThreadLessonContext);
}

/** A bot's target narrowed to the lesson on screen; a group's is unchanged. */
export function inLesson<T extends object>(target: T, lessonId: string | undefined) {
  return lessonId && "botId" in target ? { ...target, lessonId } : target;
}
