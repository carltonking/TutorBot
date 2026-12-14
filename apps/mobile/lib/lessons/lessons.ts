import { useRosterSignals } from "../api/roster-signals";
import { rpcQuery } from "../query/query";
import { useScreenQuery } from "../query/screen-query";

/**
 * A course tutor's open lessons while `enabled`: read on focus and foreground, and again on each
 * roster signal, which follows every lesson opened, finished or reopened and activity in one.
 */
export function useOpenLessons(botId: string | undefined, enabled: boolean) {
  const query = useScreenQuery(rpcQuery("lessons/list", { botId }), {
    enabled: enabled && Boolean(botId),
  });
  const { refetch } = query;
  useRosterSignals(() => refetch({ cancelRefetch: false }), enabled && Boolean(botId));
  return query.data;
}

/** One lesson with its plan; `refetch` reads it again when its thread signals a change. */
export function useLessonDetail(botId: string | undefined, lessonId: string | undefined) {
  return useScreenQuery(rpcQuery("lessons/get", { botId: botId ?? "", lessonId: lessonId ?? "" }), {
    enabled: Boolean(botId && lessonId),
  });
}
