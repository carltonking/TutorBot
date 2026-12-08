/**
 * The dashboard's right column: "Your week" (a 7-day strip and the next few deadlines, with a
 * month calendar behind "Open calendar") and the card that asks the Counselor for a study plan.
 */
import { Trans, useLingui } from "@lingui/react/macro";
import type { Assignment, AssignmentCourse } from "@rakazo/contracts";
import {
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  SectionHeading,
} from "@rakazo/ui-web";
import { ArrowRight, ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { useState } from "react";
import { comingUp, dueOnDay, monthGrid, sameDay, weekStrip } from "./assignment-dashboard";
import { monthYear, timeOfDay, weekdayDate } from "./assignment-labels";
import { courseColor } from "./assignment-overview";

export function WeekCard({
  assignments,
  coursesById,
  now,
  onOpen,
}: {
  assignments: Assignment[];
  coursesById: ReadonlyMap<string, AssignmentCourse>;
  now: Date;
  onOpen: (assignment: Assignment) => void;
}) {
  const { i18n } = useLingui();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const days = weekStrip(assignments, now);
  const next = comingUp(assignments, now);
  return (
    <Card className="gap-3 px-4">
      <div className="flex items-baseline justify-between">
        <SectionHeading as="h2">
          <Trans>Your week</Trans>
        </SectionHeading>
        <span className="text-caption text-muted-foreground">{monthYear(now)}</span>
      </div>
      {/* Seven days from today; a dot marks a day with unfinished work due. */}
      <ol className="grid grid-cols-7 gap-1 text-center">
        {days.map(({ date, due }, index) => (
          <li
            key={date.toISOString()}
            className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 ${index === 0 ? "bg-muted" : ""}`}
          >
            <span className="text-caption text-muted-foreground">
              {date.toLocaleDateString(i18n.locale || "en", { weekday: "narrow" })}
            </span>
            <span className="text-body font-medium tabular-nums">{date.getDate()}</span>
            <span
              aria-hidden="true"
              className={`size-1.5 rounded-full ${due ? "bg-foreground" : "bg-transparent"}`}
            />
          </li>
        ))}
      </ol>
      <div className="flex flex-col gap-1 border-t border-border pt-3">
        <SectionHeading variant="label" as="h3">
          <Trans>Coming up</Trans>
        </SectionHeading>
        {next.length ? (
          <ul className="flex flex-col">
            {next.map((assignment) => (
              <li key={assignment.id}>
                <EventButton
                  assignment={assignment}
                  course={coursesById.get(assignment.courseId)}
                  onOpen={() => onOpen(assignment)}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-sm text-muted-foreground">
            <Trans>No deadlines ahead.</Trans>
          </p>
        )}
      </div>
      <Button variant="text" className="w-fit px-0" onClick={() => setCalendarOpen(true)}>
        <Trans>Open calendar</Trans>
        <ArrowRight className="rtl:rotate-180" />
      </Button>
      {calendarOpen ? (
        <CalendarDialog
          assignments={assignments}
          coursesById={coursesById}
          now={now}
          onOpen={(assignment) => {
            setCalendarOpen(false);
            onOpen(assignment);
          }}
          onClose={() => setCalendarOpen(false)}
        />
      ) : null}
    </Card>
  );
}

/** One deadline: a course-colored line, the course, the title and the due day and time. */
function EventButton({
  assignment,
  course,
  onOpen,
}: {
  assignment: Assignment;
  course: AssignmentCourse | undefined;
  onOpen: () => void;
}) {
  const due = assignment.dueAt ? new Date(assignment.dueAt) : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="-mx-2 flex w-[calc(100%+1rem)] items-stretch gap-2.5 rounded-lg px-2 py-1.5 text-start transition-colors duration-150 hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
    >
      <span
        aria-hidden="true"
        className="w-1 shrink-0 rounded-full"
        style={{ backgroundColor: courseColor(assignment.courseId) }}
      />
      <span className="min-w-0 flex-1">
        {course ? (
          <span className="block truncate text-caption text-muted-foreground">{course.name}</span>
        ) : null}
        <span className="block truncate text-body-sm font-medium text-foreground">
          {assignment.title}
        </span>
        {due ? (
          <span className="block text-caption text-muted-foreground">
            {weekdayDate(due)}, {timeOfDay(due)}
          </span>
        ) : null}
      </span>
    </button>
  );
}

/** A month grid of due dates. Picking a day lists what is due that day below the grid. */
function CalendarDialog({
  assignments,
  coursesById,
  now,
  onOpen,
  onClose,
}: {
  assignments: Assignment[];
  coursesById: ReadonlyMap<string, AssignmentCourse>;
  now: Date;
  onOpen: (assignment: Assignment) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useLingui();
  const [month, setMonth] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const [picked, setPicked] = useState<Date>(now);
  const days = monthGrid(month);
  const pickedDue = dueOnDay(assignments, picked);
  const shiftMonth = (by: number) =>
    setMonth((current) => new Date(current.getFullYear(), current.getMonth() + by, 1));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md">
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-6">
          <DialogHeader className="flex-row items-center gap-2 pe-8">
            <DialogTitle className="flex-1 text-heading2 font-medium">
              {monthYear(month)}
            </DialogTitle>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t`Previous month`}
              onClick={() => shiftMonth(-1)}
            >
              <ChevronLeft className="rtl:rotate-180" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t`Next month`}
              onClick={() => shiftMonth(1)}
            >
              <ChevronRight className="rtl:rotate-180" />
            </Button>
          </DialogHeader>
          <div className="grid grid-cols-7 gap-1 text-center">
            {days.slice(0, 7).map((day) => (
              <span
                key={`head-${day.toISOString()}`}
                className="text-caption text-muted-foreground"
              >
                {day.toLocaleDateString(i18n.locale || "en", { weekday: "short" })}
              </span>
            ))}
            {days.map((day) => {
              const count = dueOnDay(assignments, day).length;
              const inMonth = day.getMonth() === month.getMonth();
              const isPicked = sameDay(day, picked);
              return (
                <button
                  key={day.toISOString()}
                  type="button"
                  aria-pressed={isPicked}
                  aria-label={weekdayDate(day)}
                  onClick={() => setPicked(day)}
                  className={`flex flex-col items-center gap-0.5 rounded-lg py-1.5 text-body-sm transition-colors duration-150 hover:bg-accent aria-pressed:bg-muted ${inMonth ? "text-foreground" : "text-faint-foreground"} ${sameDay(day, now) ? "font-semibold" : ""}`}
                >
                  <span className="tabular-nums">{day.getDate()}</span>
                  <span
                    aria-hidden="true"
                    className={`size-1.5 rounded-full ${count ? "bg-foreground" : "bg-transparent"}`}
                  />
                </button>
              );
            })}
          </div>
          <div className="flex flex-col gap-1 border-t border-border pt-3">
            <SectionHeading variant="label" as="h3">
              {weekdayDate(picked)}
            </SectionHeading>
            {pickedDue.length ? (
              <ul className="flex flex-col">
                {pickedDue.map((assignment) => (
                  <li key={assignment.id}>
                    <EventButton
                      assignment={assignment}
                      course={coursesById.get(assignment.courseId)}
                      onOpen={() => onOpen(assignment)}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body-sm text-muted-foreground">
                <Trans>Nothing due this day.</Trans>
              </p>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Asks the Counselor, in its own chat, to plan today from the student's assignments. */
export function StudyPlanCard({ onBuild }: { onBuild: () => void }) {
  return (
    <Card className="gap-2 px-4">
      <Sparkles aria-hidden="true" className="size-5 text-muted-foreground" />
      <SectionHeading as="h2">
        <Trans>A plan, not a pile</Trans>
      </SectionHeading>
      <p className="text-body-sm text-muted-foreground">
        <Trans>The Counselor turns your to-dos into a study plan for today.</Trans>
      </p>
      <Button variant="secondary" className="w-fit" onClick={onBuild}>
        <Trans>Build today's plan</Trans>
      </Button>
    </Card>
  );
}
