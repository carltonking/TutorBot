/**
 * The top of the dashboard: one card per course, the four stat tiles and the Next up card.
 */
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { Assignment, AssignmentCourse, AssignmentTutor } from "@rakazo/contracts";
import type { AssignmentTab, CourseSummary, DashboardStats, NextUpReason } from "@rakazo/core";
import { dueDate, isOverdue, timeLeft } from "@rakazo/core";
import {
  courseSubtitle,
  nextUpReasonLabel,
  shortDate,
  timeLeftLabel,
} from "@rakazo/i18n/assignments";
import { Badge, Button, Card, OptionSelect, SectionHeading, toast } from "@rakazo/ui-web";
import { ArrowRight, CalendarDays, Check, CircleAlert, Clock3 } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { useId } from "react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";

// ---------------------------------------------------------------------------------------------
// My courses
// ---------------------------------------------------------------------------------------------

export function CourseCards({
  summaries,
  tutors,
  onViewCourse,
}: {
  summaries: CourseSummary[];
  /** The student's course tutors, to pick the one that manages each course. */
  tutors: readonly AssignmentTutor[];
  /** Filters the assignment list below to one course. */
  onViewCourse: (courseId: string) => void;
}) {
  if (!summaries.length) return null;
  return (
    <section aria-labelledby="assignments-courses" className="flex flex-col gap-3">
      <SectionHeading as="h2" id="assignments-courses">
        <Trans>My courses</Trans>
      </SectionHeading>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {summaries.map((summary) => (
          <li key={summary.course.id}>
            <CourseCard
              summary={summary}
              tutors={tutors}
              onView={() => onViewCourse(summary.course.id)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function CourseCard({
  summary,
  tutors,
  onView,
}: {
  summary: CourseSummary;
  tutors: readonly AssignmentTutor[];
  onView: () => void;
}) {
  const { course, nextDue, remaining, total, completed } = summary;
  const subtitle = courseSubtitle(course);
  const next = nextDue ? dueDate(nextDue) : null;
  return (
    <Card className="flex h-full flex-col gap-0 overflow-hidden p-0" data-testid="course-card">
      <div className="flex flex-1 flex-col gap-3 px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h3 className="truncate text-body-lg font-medium text-foreground">{course.name}</h3>
            {course.term ? (
              <span className="shrink-0 text-caption text-muted-foreground">{course.term}</span>
            ) : null}
          </div>
          {subtitle ? (
            <p className="truncate text-body-sm text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        <div className="text-body-sm">
          {nextDue && next ? (
            <>
              <p className="text-muted-foreground">
                <Trans>Next due {shortDate(next)}</Trans>
              </p>
              <p className="truncate font-medium text-foreground">{nextDue.title}</p>
            </>
          ) : (
            <p className="text-muted-foreground">
              {plural(remaining, { one: "# remaining item", other: "# remaining items" })}
            </p>
          )}
        </div>
        {tutors.length ? <CourseTutorPicker course={course} tutors={tutors} /> : null}
        <Button variant="link" className="w-fit px-0" onClick={onView}>
          <Trans>View course assignments</Trans>
        </Button>
      </div>
      <div className="flex items-center justify-between border-t border-border px-4 py-2 text-body-sm text-muted-foreground">
        <span>{plural(total, { one: "# item", other: "# items" })}</span>
        <span className="flex items-center gap-1">
          <Check aria-hidden="true" className="size-3.5 text-success" />
          <Trans>{completed} complete</Trans>
        </span>
      </div>
    </Card>
  );
}

/** The value the picker uses for no tutor: the Counselor then speaks for the course. */
const NO_TUTOR = "none";

/**
 * Which tutor manages the course: it posts the course's updates and reminders. The student's
 * pick is kept; a sync never changes it.
 */
function CourseTutorPicker({
  course,
  tutors,
}: {
  course: AssignmentCourse;
  tutors: readonly AssignmentTutor[];
}) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const choose = useSave({
    save: async (botId: string | null, rpc) =>
      rpc.assignments.setCourseTutor({ courseId: course.id, botId }),
    stale: [queries.assignments.list.key()],
    onFailed: (error) => toast.error(errorText(error, t`Could not change the tutor.`)),
  });
  const current = tutors.some((tutor) => tutor.id === course.tutorBotId)
    ? course.tutorBotId!
    : NO_TUTOR;
  return (
    <div className="flex items-center justify-between gap-3">
      <span id={id} className="text-body-sm text-muted-foreground">
        <Trans>Tutor</Trans>
      </span>
      <OptionSelect
        size="sm"
        className="w-48"
        aria-labelledby={id}
        data-testid="course-tutor"
        disabled={choose.pending}
        value={current}
        options={[
          ...tutors.map((tutor) => ({ value: tutor.id, label: tutor.name })),
          { value: NO_TUTOR, label: t`No tutor` },
        ]}
        onValueChange={(value) => {
          if (value !== current) choose.run(value === NO_TUTOR ? null : value);
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Stat tiles
// ---------------------------------------------------------------------------------------------

export function StatTiles({
  stats,
  onPick,
}: {
  stats: DashboardStats;
  /** Clicking a tile shows the matching tab of the list. */
  onPick: (tab: AssignmentTab) => void;
}) {
  const { t } = useLingui();
  const tiles: {
    label: string;
    value: number;
    line: string;
    Icon: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
    tone?: string;
    tab: AssignmentTab;
  }[] = [
    {
      label: t`Due today`,
      value: stats.dueToday,
      line: stats.dueToday ? t`Due later today` : t`Nothing left for today`,
      Icon: Clock3,
      tab: "upcoming",
    },
    {
      label: t`This week`,
      value: stats.thisWeek,
      line: t`Due in the next 7 days`,
      Icon: CalendarDays,
      tab: "upcoming",
    },
    {
      label: t`Completed`,
      value: stats.completed,
      line: t`Submitted, graded or done`,
      Icon: Check,
      tone: "text-success",
      tab: "completed",
    },
    {
      label: t`Overdue`,
      value: stats.overdue,
      line: stats.overdue ? t`Past due` : t`Nothing overdue`,
      Icon: CircleAlert,
      tone: stats.overdue ? "text-destructive" : undefined,
      tab: "overdue",
    },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {tiles.map(({ label, value, line, Icon, tone, tab }) => (
        <button
          key={label}
          type="button"
          onClick={() => onPick(tab)}
          className="flex flex-col gap-1 rounded-xl bg-card px-4 py-3 text-start ring-1 ring-foreground/10 transition-colors duration-150 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <span className="flex items-center justify-between text-body-sm text-muted-foreground">
            {label}
            <Icon aria-hidden className={`size-4 ${tone ?? ""}`} />
          </span>
          <span className="text-heading1 font-medium tabular-nums text-foreground">{value}</span>
          {/* Wraps instead of truncating: on a phone the caption would otherwise be cut mid-sentence. */}
          <span className="text-caption text-muted-foreground">{line}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Next up
// ---------------------------------------------------------------------------------------------

export function NextUpCard({
  next,
  course,
  now,
  onOpen,
}: {
  next: { assignment: Assignment; reason: NextUpReason };
  course: AssignmentCourse | undefined;
  now: Date;
  onOpen: (assignment: Assignment) => void;
}) {
  const { t } = useLingui();
  const { assignment, reason } = next;
  const overdue = isOverdue(assignment, now);
  return (
    <Card className="flex-row items-center gap-4 px-5 py-4" data-testid="next-up">
      <div className="min-w-0 flex-1">
        <p className="text-label font-medium text-muted-foreground">
          <Trans>Next up</Trans>
        </p>
        {course ? (
          <p className="truncate text-body-sm text-muted-foreground">{course.name}</p>
        ) : null}
        <h3 className="truncate text-heading3 font-medium text-foreground">{assignment.title}</h3>
        <p className="text-body-sm text-muted-foreground">{nextUpReasonLabel(reason)}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {assignment.estimatedMinutes ? (
            <MetaPill>
              <Clock3 aria-hidden="true" className="size-3.5" />
              <Trans>{assignment.estimatedMinutes} min estimated</Trans>
            </MetaPill>
          ) : null}
          <Badge variant={overdue ? "destructive" : "secondary"}>
            {timeLeftLabel(timeLeft(assignment, now))}
          </Badge>
        </div>
      </div>
      <Button
        variant="secondary"
        size="icon-lg"
        aria-label={t`Open ${assignment.title}`}
        onClick={() => onOpen(assignment)}
      >
        <ArrowRight className="rtl:rotate-180" />
      </Button>
    </Card>
  );
}

function MetaPill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 text-caption text-muted-foreground">
      {children}
    </span>
  );
}
