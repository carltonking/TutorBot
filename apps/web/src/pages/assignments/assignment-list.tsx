/**
 * "Your assignments": the Upcoming, Overdue and Completed tabs, a search box, and the rows.
 * Upcoming is split into day groups (Today, Tomorrow, Later this week, Later, Other).
 */
import { Trans, useLingui } from "@lingui/react/macro";
import type { Assignment, AssignmentCourse } from "@rakazo/contracts";
import {
  Badge,
  Button,
  ListSearchInput,
  SectionHeading,
  Tabs,
  TabsList,
  TabsTrigger,
  toast,
} from "@rakazo/ui-web";
import { Check, Undo2, X } from "lucide-react";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import type { AssignmentTab } from "./assignment-dashboard";
import { dueDate, groupUpcoming, isOverdue, sameDay, timeLeft } from "./assignment-dashboard";
import {
  groupLabel,
  shortDate,
  statusLabel,
  timeLeftLabel,
  timeOfDay,
  typeLabel,
  weekdayDate,
} from "./assignment-labels";

export function AssignmentList({
  rows,
  tab,
  onTabChange,
  overdueCount,
  query,
  onQueryChange,
  course,
  onClearCourse,
  coursesById,
  now,
  onOpen,
}: {
  /** The rows of the current tab, already filtered by search and course. */
  rows: Assignment[];
  tab: AssignmentTab;
  onTabChange: (tab: AssignmentTab) => void;
  overdueCount: number;
  query: string;
  onQueryChange: (query: string) => void;
  /** The course the list is narrowed to, from a course card's link. */
  course: AssignmentCourse | undefined;
  onClearCourse: () => void;
  coursesById: ReadonlyMap<string, AssignmentCourse>;
  now: Date;
  onOpen: (assignment: Assignment) => void;
}) {
  const { t } = useLingui();
  // Only Upcoming is split by day; Overdue and Completed are one list each.
  const groups =
    tab === "upcoming"
      ? groupUpcoming(rows, now)
      : rows.length
        ? [{ key: null, assignments: rows }]
        : [];
  return (
    <section aria-labelledby="assignments-list" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <SectionHeading as="h2" id="assignments-list">
          <Trans>Your assignments</Trans>
        </SectionHeading>
        <span className="text-body-sm tabular-nums text-muted-foreground">{rows.length}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs value={tab} onValueChange={(next) => onTabChange(next as AssignmentTab)}>
          <TabsList>
            <TabsTrigger value="upcoming">
              <Trans>Upcoming</Trans>
            </TabsTrigger>
            <TabsTrigger value="overdue">
              <Trans>Overdue</Trans>
              {overdueCount > 0 ? (
                <span className="tabular-nums text-destructive">{overdueCount}</span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="completed">
              <Trans>Completed</Trans>
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="w-full sm:w-64">
          <ListSearchInput
            query={query}
            setQuery={onQueryChange}
            label={t`Search assignments`}
            placeholder={t`Search`}
          />
        </div>
      </div>
      {course ? (
        <div className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <Trans>Showing {course.name}</Trans>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t`Show all courses`}
            onClick={onClearCourse}
          >
            <X />
          </Button>
        </div>
      ) : null}
      {groups.length ? (
        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <div key={group.key ?? tab} className="flex flex-col gap-1.5">
              {group.key ? (
                <SectionHeading variant="label" as="h3" className="flex gap-2 px-4">
                  <span>{groupLabel(group.key)}</span>
                  <span className="tabular-nums">{group.assignments.length}</span>
                  {group.key === "today" ? <span>{shortDate(now)}</span> : null}
                </SectionHeading>
              ) : null}
              <ul className="flex flex-col overflow-hidden rounded-xl bg-card ring-1 ring-foreground/10">
                {group.assignments.map((assignment) => (
                  <li key={assignment.id} className="border-b border-border last:border-b-0">
                    <AssignmentRow
                      assignment={assignment}
                      course={coursesById.get(assignment.courseId)}
                      now={now}
                      onOpen={() => onOpen(assignment)}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="rounded-xl bg-muted/50 px-4 py-6 text-center text-body text-muted-foreground">
          {query || course ? (
            <Trans>No assignments match.</Trans>
          ) : tab === "overdue" ? (
            <Trans>Nothing overdue.</Trans>
          ) : tab === "completed" ? (
            <Trans>Submitted, graded or done work shows here.</Trans>
          ) : (
            <Trans>Nothing coming up.</Trans>
          )}
        </p>
      )}
    </section>
  );
}

/** One assignment row; the whole row opens the detail dialog. */
function AssignmentRow({
  assignment,
  course,
  now,
  onOpen,
}: {
  assignment: Assignment;
  course: AssignmentCourse | undefined;
  now: Date;
  onOpen: () => void;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  // The same save as the detail dialog's button.
  const markDone = useSave({
    save: async (_input: undefined, rpc) =>
      rpc.assignments.update({ assignmentId: assignment.id, done: !assignment.done }),
    stale: [queries.assignments.list.key()],
    onFailed: () => toast.error(t`Could not save your changes.`),
  });
  const due = dueDate(assignment);
  const overdue = isOverdue(assignment, now);
  // Work the platform shows submitted or graded needs no button; an empty slot keeps the due
  // times lined up down the list.
  const canMarkDone = assignment.done || !assignment.completed;
  // "Calculus I, Homework": the course and the kind of work, joined by a comma.
  const kicker = [course?.name, typeLabel(assignment.type)].filter(Boolean).join(", ");
  return (
    <div className="flex items-center gap-1 pe-2 transition-colors duration-150 focus-within:bg-accent hover:bg-accent">
      <button
        type="button"
        onClick={onOpen}
        data-testid="assignment-row"
        className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 text-start focus-visible:outline-none"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-caption text-muted-foreground">{kicker}</p>
          <p className="truncate text-body font-medium text-foreground">{assignment.title}</p>
          <Badge variant="outline" className="mt-1">
            {`${assignment.platformName}, ${assignment.done ? t`Done` : statusLabel(assignment.status)}`}
          </Badge>
        </div>
        <div className="shrink-0 text-end text-body-sm">
          {/* Due today shows just the time; the "Today" heading already says the day. */}
          {due ? (
            <p className="text-foreground">
              {sameDay(due, now) ? timeOfDay(due) : `${weekdayDate(due)}, ${timeOfDay(due)}`}
            </p>
          ) : null}
          {/* A finished row already shows its status in the badge. */}
          {assignment.completed ? null : (
            <p className={overdue ? "text-destructive" : "text-muted-foreground"}>
              {timeLeftLabel(timeLeft(assignment, now))}
            </p>
          )}
        </div>
      </button>
      {canMarkDone ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label={assignment.done ? t`Mark not done` : t`Mark done`}
          disabled={markDone.pending}
          onClick={() => markDone.run(undefined)}
        >
          {assignment.done ? <Undo2 /> : <Check />}
        </Button>
      ) : (
        <span aria-hidden className="w-8 shrink-0" />
      )}
    </div>
  );
}
