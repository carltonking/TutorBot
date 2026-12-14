import type { Bot, LessonSummary } from "@rakazo/contracts";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import type { SpaceQueries } from "../../../lib/query/query";
import type { ActiveLesson } from "../use-active-chat";
import type { RosterSignals } from "../use-browser-notifications";
import { LessonHeaderActions } from "./lesson-actions";
import { LessonPlanCard } from "./lesson-plan-card";
import { lessonPath } from "./lesson-route";
import { useOpenLessons } from "./use-lessons";

/** What the shell shows of a course tutor's lessons: the sidebar's, and the open one's. */
export function useShellLessons({
  queries,
  bots,
  active,
  lesson: { id: lessonId },
  rosterSignals: roster,
  navigate,
}: {
  queries: SpaceQueries;
  bots: readonly Bot[];
  active: Bot | undefined;
  lesson: ActiveLesson;
  /** The server's roster signals, which also say the lessons may have changed. */
  rosterSignals: RosterSignals;
  navigate: (path: string) => void;
}) {
  const { byBot, refresh } = useOpenLessons(queries, bots);
  const { data: detail } = useQuery({
    ...queries.lessons.get.queryOptions({
      input: { botId: active?.id ?? "", lessonId: lessonId ?? "" },
    }),
    enabled: Boolean(active && lessonId),
  });
  const shown = detail && detail.id === lessonId ? detail : undefined;
  const open = useCallback(
    (opened: Pick<LessonSummary, "id" | "botId">) => navigate(lessonPath(opened.botId, opened.id)),
    [navigate],
  );
  const signals = useMemo<RosterSignals>(
    () => ({
      changed() {
        roster.changed();
        refresh();
      },
    }),
    [roster, refresh],
  );
  return {
    lessonId,
    refresh,
    open,
    roster: signals,
    header: {
      lessonTitle: lessonId ? shown?.title : undefined,
      lessonActions: (
        <LessonHeaderActions bot={active} lessonId={lessonId} lesson={shown} onOpenLesson={open} />
      ),
      lessonPlan: lessonId && shown ? <LessonPlanCard plan={shown.plan} /> : undefined,
    },
    sidebar: { lessonsByBot: byBot, activeLessonId: lessonId },
  };
}
