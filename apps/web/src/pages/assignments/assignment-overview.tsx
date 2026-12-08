/**
 * The top of the dashboard: one card per course, the four stat tiles and the Next up card.
 */
import { plural } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { Assignment, AssignmentCourse } from "@rakazo/contracts";
import { botColors } from "@rakazo/ui-tokens";
import { Badge, Button, Card, SectionHeading } from "@rakazo/ui-web";
import { ArrowRight, CalendarDays, Check, CircleAlert, Clock3 } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import type {
  AssignmentTab,
  CourseSummary,
  DashboardStats,
  NextUpReason,
} from "./assignment-dashboard";
import { courseColorIndex, dueDate, isOverdue, timeLeft } from "./assignment-dashboard";
import { courseSubtitle, nextUpReasonLabel, shortDate, timeLeftLabel } from "./assignment-labels";

/**
 * A course's color, from the bot identity palette (the app's only hues), chosen by its id so it
 * never changes between visits.
 */
export function courseColor(courseId: string): string {
  return botColors[courseColorIndex(courseId, botColors.length)] ?? botColors[0];
}

// ---------------------------------------------------------------------------------------------
// My courses
// ---------------------------------------------------------------------------------------------

export function CourseCards({
  summaries,
  onViewCourse,
}: {
  summaries: CourseSummary[];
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
            <CourseCard summary={summary} onView={() => onViewCourse(summary.course.id)} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function CourseCard({ summary, onView }: { summary: CourseSummary; onView: () => void }) {
  const { course, nextDue, remaining, total, completed } = summary;
  const subtitle = courseSubtitle(course);
  const next = nextDue ? dueDate(nextDue) : null;
  return (
    <Card className="flex h-full flex-col gap-0 overflow-hidden p-0" data-testid="course-card">
      {/* The thin color strip that tells courses apart at a glance. */}
      <div aria-hidden="true" className="h-1" style={{ backgroundColor: courseColor(course.id) }} />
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
      line: stats.dueToday ? t`You've got this` : t`Nothing left for today`,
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
      line: stats.completed ? t`Submitted or graded. Nice work` : t`Your first one is coming`,
      Icon: Check,
      tone: "text-success",
      tab: "completed",
    },
    {
      label: t`Overdue`,
      value: stats.overdue,
      line: stats.overdue ? t`Past due, still worth finishing` : t`You're all caught up`,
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
