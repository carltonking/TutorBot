import { Trans, useLingui } from "@lingui/react/macro";
import type { Assignment, AssignmentCourse } from "@rakazo/contracts";
import { dueDate, safeAssignmentUrl } from "@rakazo/core";
import { fullDateTime, statusLabel } from "@rakazo/i18n/assignments";
import {
  Badge,
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@rakazo/ui-web";
import { ExternalLink } from "lucide-react";
import { Notice } from "../../components/Notice";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";

/** One assignment opened from the dashboard: what the platform says about it. */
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
  const queries = useSpaceQueries();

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

          {markDone.error ? (
            <Notice tone="error">
              {errorText(markDone.error, t`Could not save your changes.`)}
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
              variant={assignment.done ? "secondary" : "default"}
              disabled={markDone.pending}
              onClick={() => markDone.run(undefined)}
            >
              {assignment.done ? <Trans>Mark not done</Trans> : <Trans>Mark done</Trans>}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
