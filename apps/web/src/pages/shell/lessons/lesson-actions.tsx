import { useLingui } from "@lingui/react/macro";
import type { Bot, LessonDetail, LessonSummary } from "@rakazo/contracts";
import { MAX_OPEN_LESSONS } from "@rakazo/contracts";
import { Button, toast } from "@rakazo/ui-web";
import { RotateCcw } from "lucide-react";
import { useState } from "react";
import { IconTooltip } from "../../../components/IconTooltip";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorCode, errorText } from "../../../lib/query/user-error";
import { LessonIcon, LessonStateIcon } from "./lesson-icons";
import { NewLessonDialog } from "./new-lesson-dialog";
import { isCourseTutor } from "./use-lessons";

type LessonTarget = { botId: string; lessonId: string };

/** Finishes or reopens a lesson; reopening is refused while the tutor has its fill of open ones. */
export function useLessonResolution(bot: Pick<Bot, "name"> | undefined) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const stale = [queries.lessons.key()];
  const finish = useSave({
    save: (target: LessonTarget, rpc) => rpc.lessons.resolve(target),
    stale,
    onFailed: (error) => toast.error(errorText(error, t`Could not finish the lesson`)),
  });
  const reopen = useSave({
    save: (target: LessonTarget, rpc) => rpc.lessons.reopen(target),
    stale,
    onFailed: (error) =>
      toast.error(
        errorCode(error) === "lesson_limit"
          ? t`${bot?.name ?? ""} already has ${MAX_OPEN_LESSONS} open lessons. Finish one to reopen this one.`
          : errorText(error, t`Could not reopen the lesson`),
      ),
  });
  return { finish, reopen };
}

/**
 * The chat header's lesson control: New lesson in a course tutor's own chat, and Finish or
 * Reopen in one of its lessons.
 */
export function LessonHeaderActions({
  bot,
  lessonId,
  lesson,
  onOpenLesson,
}: {
  bot: Bot | undefined;
  lessonId: string | undefined;
  lesson: LessonDetail | undefined;
  onOpenLesson: (lesson: LessonSummary) => void;
}) {
  const { t } = useLingui();
  const [creating, setCreating] = useState(false);
  const { finish, reopen } = useLessonResolution(bot);
  if (!bot || !isCourseTutor(bot)) return null;
  if (!lessonId) {
    return (
      <>
        <IconTooltip label={t`New lesson`}>
          <Button
            variant="floating"
            size="icon-lg"
            aria-label={t`New lesson`}
            onClick={() => setCreating(true)}
            className="app-no-drag"
          >
            <LessonIcon strokeWidth={1.75} className="size-4.5" />
          </Button>
        </IconTooltip>
        {creating ? (
          <NewLessonDialog
            bot={bot}
            onCancel={() => setCreating(false)}
            onOpened={(opened) => {
              setCreating(false);
              onOpenLesson(opened);
            }}
          />
        ) : null}
      </>
    );
  }
  if (!lesson) return null;
  const target = { botId: bot.id, lessonId };
  const done = lesson.state === "done";
  const label = done ? t`Reopen lesson` : t`Finish lesson`;
  return (
    <IconTooltip label={label}>
      <Button
        variant="floating"
        size="icon-lg"
        aria-label={label}
        disabled={finish.pending || reopen.pending}
        onClick={() => (done ? reopen.run(target) : finish.run(target))}
        className="app-no-drag"
      >
        {done ? (
          <RotateCcw strokeWidth={1.75} className="size-4.5" />
        ) : (
          <LessonStateIcon state="done" className="size-4.5" />
        )}
      </Button>
    </IconTooltip>
  );
}
