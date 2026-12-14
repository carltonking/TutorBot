import { Trans } from "@lingui/react/macro";
import type { LessonSummary } from "@rakazo/contracts";
import { LessonStateIcon, useLessonStateLabel } from "./lesson-icons";

/** A course tutor's open lessons, nested under its row in the chat list. */
export function SidebarLessons({
  lessons,
  activeLessonId,
  compact,
  onOpen,
}: {
  lessons: readonly LessonSummary[];
  activeLessonId: string | undefined;
  compact: boolean;
  onOpen: (lesson: LessonSummary) => void;
}) {
  const stateLabel = useLessonStateLabel();
  if (!lessons.length) return null;
  return (
    // Inset to the tutor's name, so the lessons read as its own.
    <ul data-roster-lessons="" className={`flex flex-col gap-0.5 ${compact ? "ps-9" : "ps-12"}`}>
      {lessons.map((lesson) => {
        const selected = lesson.id === activeLessonId;
        return (
          <li key={lesson.id}>
            <button
              type="button"
              data-roster-lesson-id={lesson.id}
              data-roster-unread={lesson.unread ? "true" : undefined}
              aria-current={selected ? "page" : undefined}
              onClick={() => onOpen(lesson)}
              className={`flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-body-sm transition-colors duration-150 hover:bg-accent ${
                selected ? "bg-sidebar-accent" : ""
              } ${lesson.unread ? "font-medium text-foreground" : "text-muted-foreground"}`}
            >
              <LessonStateIcon
                state={lesson.state}
                className={`shrink-0 ${lesson.state === "working" ? "text-status-working" : ""}`}
              />
              <span className="sr-only">{stateLabel(lesson.state)}, </span>
              <span dir="auto" className="min-w-0 flex-1 truncate">
                {lesson.title}
              </span>
              {lesson.unread ? (
                <>
                  <span
                    aria-hidden="true"
                    data-roster-unread-dot
                    className="inline-block h-2 w-2 shrink-0 rounded-full bg-unread"
                  />
                  <span className="sr-only">
                    <Trans> (unread)</Trans>
                  </span>
                </>
              ) : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
