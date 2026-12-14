import type { Bot, LessonSummary } from "@rakazo/contracts";
import { hasCourseTutorInstructions } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { SpaceQueries } from "../../../lib/query/query";
import { queryClient } from "../../../lib/query/query";

/** A course tutor keeps lessons beside its course chat. */
export function isCourseTutor(bot: Pick<Bot, "instructions"> | undefined): boolean {
  return Boolean(bot && hasCourseTutorInstructions(bot.instructions));
}

/**
 * The Space's open lessons by tutor, for the sidebar. Read once and again on each roster signal,
 * which the server sends when a lesson opens, changes state or finishes.
 */
export function useOpenLessons(queries: SpaceQueries, bots: readonly Bot[]) {
  const enabled = bots.some(isCourseTutor);
  const { data } = useQuery({ ...queries.lessons.list.queryOptions({ input: {} }), enabled });
  const byBot = useMemo(() => {
    const lessons = new Map<string, LessonSummary[]>();
    for (const lesson of enabled ? (data ?? []) : []) {
      lessons.set(lesson.botId, [...(lessons.get(lesson.botId) ?? []), lesson]);
    }
    return lessons;
  }, [data, enabled]);
  const refresh = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queries.lessons.key() });
  }, [queries]);
  return { byBot, refresh };
}
