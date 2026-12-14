import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot, LessonSummary } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { IconTooltip } from "../../../components/IconTooltip";
import { useSpaceQueries } from "../../../lib/query/query";
import { PanelSection } from "../bots/bot-settings-sections";
import { useLessonResolution } from "./lesson-actions";
import { LessonStateIcon } from "./lesson-icons";
import { isCourseTutor } from "./use-lessons";

/** A course tutor's finished lessons in its panel, to read again or reopen. Hidden until one is. */
export function FinishedLessons({
  bot,
  onOpen,
}: {
  bot: Bot;
  onOpen: (lesson: LessonSummary) => void;
}) {
  const tutor = isCourseTutor(bot);
  const queries = useSpaceQueries();
  const { data: lessons = [] } = useQuery({
    ...queries.lessons.list.queryOptions({ input: { botId: bot.id, done: true } }),
    enabled: tutor,
  });
  if (!tutor || !lessons.length) return null;
  return (
    <PanelSection label={<Trans>Finished lessons</Trans>}>
      <ul data-testid="finished-lessons" className="flex flex-col gap-0.5">
        {lessons.map((lesson) => (
          <FinishedLesson key={lesson.id} bot={bot} lesson={lesson} onOpen={onOpen} />
        ))}
      </ul>
    </PanelSection>
  );
}

function FinishedLesson({
  bot,
  lesson,
  onOpen,
}: {
  bot: Bot;
  lesson: LessonSummary;
  onOpen: (lesson: LessonSummary) => void;
}) {
  const { t } = useLingui();
  const { reopen } = useLessonResolution(bot);
  const label = t`Reopen ${lesson.title}`;
  return (
    <li className="flex items-center gap-1">
      <button
        type="button"
        onClick={() => onOpen(lesson)}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-start text-body text-foreground transition-colors duration-150 hover:bg-accent"
      >
        <LessonStateIcon state="done" className="shrink-0 text-muted-foreground" />
        <span dir="auto" className="truncate">
          {lesson.title}
        </span>
      </button>
      <IconTooltip label={label}>
        <Button
          variant="ghost"
          size="icon"
          aria-label={label}
          disabled={reopen.pending}
          onClick={() => reopen.run({ botId: bot.id, lessonId: lesson.id })}
          className="text-muted-foreground"
        >
          <RotateCcw className="size-4" strokeWidth={1.75} />
        </Button>
      </IconTooltip>
    </li>
  );
}
