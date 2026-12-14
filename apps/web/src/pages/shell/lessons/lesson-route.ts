/** The route of one of a course tutor's lessons. */
export function lessonPath(botId: string, lessonId: string): string {
  return `/app/${encodeURIComponent(botId)}/l/${encodeURIComponent(lessonId)}`;
}

/** Where an alert about a chat opens it: a group, one of a tutor's lessons, or a bot's chat. */
export function chatPath(chat: { botId: string; groupId?: string; lessonId?: string }): string {
  if (chat.groupId) return `/app/g/${chat.groupId}`;
  if (chat.lessonId) return lessonPath(chat.botId, chat.lessonId);
  return `/app/${chat.botId}`;
}

/** A bot's thread as the thread routes take it: its own chat, or one of its lessons. */
export function botThread(
  botId: string,
  lessonId: string | null | undefined,
): { botId: string; lessonId?: string } {
  return lessonId ? { botId, lessonId } : { botId };
}

/** Whether a snapshot is the bot's open chat: the lesson when one is open, else its own chat. */
export function snapshotIsBotChat<T extends { botId?: string; groupId?: string; threadId: string }>(
  snapshot: T | null | undefined,
  bot: { id: string; threadId: string } | undefined,
  lessonId: string | undefined,
): snapshot is T {
  if (!snapshot || !bot || snapshot.groupId || snapshot.botId !== bot.id) return false;
  return snapshot.threadId === (lessonId ?? bot.threadId);
}
