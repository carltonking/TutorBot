import { Trans, useLingui } from "@lingui/react/macro";
import type { Assignment, AssignmentCourse, AssignmentPriority } from "@rakazo/contracts";
import { ASSIGNMENT_MINUTES_MAX, ASSIGNMENT_NOTES_MAX_LENGTH } from "@rakazo/contracts";
import {
  Badge,
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
  OptionSelect,
  Textarea,
} from "@rakazo/ui-web";
import { ExternalLink } from "lucide-react";
import { useId, useState } from "react";
import { Notice } from "../../components/Notice";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { dueDate } from "./assignment-dashboard";
import { fullDateTime, priorityOptions, statusLabel } from "./assignment-labels";

/**
 * Only http(s) links become a button: a link the platform gave could in theory be a
 * `javascript:` address, which must never run in the app.
 */
export function safeAssignmentUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/**
 * Turns the minutes box's text into what the server accepts: a whole number of minutes in range,
 * or null for an empty box (no estimate). `undefined` means the text is not valid.
 */
function parseMinutes(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const minutes = Number(trimmed);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= ASSIGNMENT_MINUTES_MAX
    ? minutes
    : undefined;
}

/** One assignment opened from the dashboard: what the platform says, plus the student's own fields. */
export function AssignmentDetailDialog({
  assignment,
  course,
  onClose,
}: {
  assignment: Assignment;
  course: AssignmentCourse | undefined;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const ids = useId();
  const queries = useSpaceQueries();
  // The form starts from the saved values; the dialog is remounted per assignment (see `key`
  // where it is rendered), so these never carry over from another assignment.
  const [minutesText, setMinutesText] = useState(assignment.estimatedMinutes?.toString() ?? "");
  const [priority, setPriority] = useState<AssignmentPriority>(assignment.priority);
  const [notes, setNotes] = useState(assignment.notes);
  // A number box holding text like "e" or "1e" reports an empty value, which looks the same as
  // a blank box. The browser still knows the text is bad, so remember that and refuse to save,
  // instead of quietly erasing the student's estimate.
  const [minutesUnreadable, setMinutesUnreadable] = useState(false);
  const minutes = minutesUnreadable ? undefined : parseMinutes(minutesText);

  // Saving sends only the student's own fields; platform fields are read-only on the server.
  const save = useSave({
    save: async (_input: undefined, rpc) =>
      rpc.assignments.update({
        assignmentId: assignment.id,
        estimatedMinutes: minutes ?? null,
        priority,
        notes,
      }),
    stale: [queries.assignments.list.key()],
    onSaved: onClose,
    closesScreen: true,
  });

  // One button for the student's own "done": it leaves Overdue and Upcoming, and a sync keeps it.
  // Work the platform already shows submitted or graded needs no button.
  const markDone = useSave({
    save: async (_input: undefined, rpc) =>
      rpc.assignments.update({ assignmentId: assignment.id, done: !assignment.done }),
    stale: [queries.assignments.list.key()],
    onSaved: onClose,
    closesScreen: true,
  });

  const due = dueDate(assignment);
  const url = safeAssignmentUrl(assignment.url);
  const score =
    assignment.score !== null && assignment.points !== null
      ? `${assignment.score} / ${assignment.points}`
      : assignment.points !== null
        ? t`${assignment.points} points`
        : t`Not graded yet`;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="md" data-testid="assignment-detail">
        {/* The large dialog sizes lay out their own padding and scrolling. */}
        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-6">
          <DialogHeader>
            <div className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
              <Badge variant="outline">{assignment.platformName}</Badge>
              {course ? <span className="truncate">{course.name}</span> : null}
            </div>
            <DialogTitle className="text-heading2 font-medium">{assignment.title}</DialogTitle>
            <p className="text-body text-muted-foreground">
              {due ? fullDateTime(due) : <Trans>No due date</Trans>}
            </p>
          </DialogHeader>

          {/* What the platform says: read-only. */}
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-muted/50 px-4 py-3">
              <dt className="text-label text-muted-foreground">
                <Trans>Status</Trans>
              </dt>
              <dd className="text-body font-medium">{statusLabel(assignment.status)}</dd>
            </div>
            <div className="rounded-xl bg-muted/50 px-4 py-3">
              <dt className="text-label text-muted-foreground">
                <Trans>Score</Trans>
              </dt>
              <dd className="text-body font-medium tabular-nums">{score}</dd>
            </div>
          </dl>

          {/* The student's own fields: a sync never changes these. */}
          <FieldGroup>
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field data-invalid={minutes === undefined || undefined}>
                <FieldLabel htmlFor={`${ids}-minutes`}>
                  <Trans>Estimated minutes</Trans>
                </FieldLabel>
                <Input
                  id={`${ids}-minutes`}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={ASSIGNMENT_MINUTES_MAX}
                  step={1}
                  value={minutesText}
                  aria-invalid={minutes === undefined || undefined}
                  onChange={(event) => {
                    save.reset();
                    setMinutesText(event.target.value);
                    setMinutesUnreadable(event.target.validity.badInput);
                  }}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${ids}-priority`}>
                  <Trans>Priority</Trans>
                </FieldLabel>
                <OptionSelect
                  id={`${ids}-priority`}
                  data-testid="assignment-priority"
                  value={priority}
                  options={priorityOptions()}
                  onValueChange={(next) => {
                    save.reset();
                    setPriority(next);
                  }}
                />
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor={`${ids}-notes`}>
                <Trans>My notes</Trans>
              </FieldLabel>
              <Textarea
                id={`${ids}-notes`}
                value={notes}
                maxLength={ASSIGNMENT_NOTES_MAX_LENGTH}
                rows={4}
                onChange={(event) => {
                  save.reset();
                  setNotes(event.target.value);
                }}
              />
            </Field>
          </FieldGroup>

          {save.error || markDone.error ? (
            <Notice tone="error">
              {errorText(save.error ?? markDone.error, t`Could not save your changes.`)}
            </Notice>
          ) : null}
          <p className="text-caption text-faint-foreground">
            <Trans>Last synced {formatRelativeTime(assignment.lastSyncedAt)}</Trans>
          </p>
        </div>
        <DialogFooter className="m-0 rounded-b-2xl">
          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: "secondary" })}
            >
              <ExternalLink data-icon="inline-start" />
              <Trans>Open assignment</Trans>
            </a>
          ) : null}
          {assignment.done || !assignment.completed ? (
            <Button
              variant="secondary"
              disabled={save.pending || markDone.pending}
              onClick={() => markDone.run(undefined)}
            >
              {assignment.done ? <Trans>Mark not done</Trans> : <Trans>Mark done</Trans>}
            </Button>
          ) : null}
          <Button
            disabled={save.pending || markDone.pending || minutes === undefined}
            onClick={() => save.run(undefined)}
          >
            {save.pending ? <Trans>Saving…</Trans> : <Trans>Save changes</Trans>}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
