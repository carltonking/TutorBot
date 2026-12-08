/**
 * The Assignments dashboard at /app/assignments: the student's courses and assignments that the
 * Counselor synced from their school sites, what is due, and a way to sync again.
 *
 * The page reads `assignments.list` once. It never polls: when a sync saves new work, the server
 * signals an `assignments` change and the query layer reads the list again by itself.
 */
import { Trans, useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import type { Assignment, AssignmentDashboard, AssignmentSyncStatus } from "@rakazo/contracts";
import {
  Button,
  buttonVariants,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Spinner,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, GraduationCap, RefreshCw } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { IconTooltip } from "../../components/IconTooltip";
import { Notice } from "../../components/Notice";
import { WindowChrome } from "../../components/WindowChrome";
import {
  composerDraftKey,
  readComposerDraft,
  replaceComposerDraft,
} from "../../lib/composer/composer-draft";
import { formatRelativeTime } from "../../lib/locale/relative-time";
import { desktopBridge } from "../../lib/platform/desktop";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { searchString, withShellOverlay } from "../shell/shell-overlay-url";
import type { AssignmentTab } from "./assignment-dashboard";
import {
  assignmentsForTab,
  courseSummaries,
  dashboardStats,
  nextUp,
  searchAssignments,
} from "./assignment-dashboard";
import { AssignmentDetailDialog } from "./assignment-detail-dialog";
import { AssignmentList } from "./assignment-list";
import { CourseCards, NextUpCard, StatTiles } from "./assignment-overview";
import { StudyPlanCard, WeekCard } from "./assignment-week";

/** Connect apps opens over the chat screen; the School sites section sits at its top. */
const SCHOOL_SITES_PATH = `/app${searchString(
  withShellOverlay(new URLSearchParams(), { kind: "integrations" }),
)}`;

export function AssignmentsPage() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const list = useQuery(queries.assignments.list.queryOptions());
  // Ticks once a minute so "3 hours left" and the groups stay right while the page is open.
  const now = new Date(useNow(60_000));
  const dashboard = list.data;
  // One sync request for the whole page, so its pending state and error show wherever needed.
  const syncNow = useSyncNow();

  return (
    <div className="flex h-full min-w-0 flex-col bg-background text-foreground/90">
      <header className="app-drag flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-3">
        {desktopBridge() ? <WindowChrome /> : null}
        <div className="flex min-w-fit flex-1 items-center gap-1">
          <IconTooltip label={t`Back`}>
            <Link
              to="/app"
              aria-label={t`Back`}
              className={buttonVariants({
                variant: "ghost",
                size: "icon",
                className: "app-no-drag text-muted-foreground",
              })}
            >
              <ChevronLeft className="rtl:rotate-180" />
            </Link>
          </IconTooltip>
          <h1 className="font-medium text-foreground">
            <Trans>Assignments</Trans>
          </h1>
        </div>
        {/* Before the first sync the page body offers Sync now itself. */}
        {dashboard && (dashboard.sync.state !== "never" || dashboard.assignments.length) ? (
          <SyncControls sync={dashboard.sync} now={now} syncNow={syncNow} />
        ) : null}
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-6 py-6">
          {dashboard ? (
            <Dashboard dashboard={dashboard} now={now} syncNow={syncNow} />
          ) : list.error ? (
            <Notice tone="error">
              {errorText(list.error, t`Could not load your assignments.`)}
            </Notice>
          ) : (
            <div className="flex justify-center py-16">
              <Spinner />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Starts a sync now. Shared by the header button and the first-sync empty state. */
function useSyncNow() {
  const queries = useSpaceQueries();
  return useSave({
    save: async (_input: undefined, rpc) =>
      rpc.assignments.syncNow({
        // The browser's time zone, such as "America/New_York", for the Counselor's schedule.
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      }),
    stale: [queries.assignments.list.key(), queries.assignments.syncStatus.key()],
  });
}

type SyncNow = ReturnType<typeof useSyncNow>;

/** "Last synced 5 minutes ago" and the Sync now button, in the page header. */
function SyncControls({
  sync,
  now,
  syncNow,
}: {
  sync: AssignmentSyncStatus;
  now: Date;
  syncNow: SyncNow;
}) {
  const running = sync.state === "running" || syncNow.pending;
  // Without a Counselor nothing can run the sync, and without school sites there is nothing to
  // sync from (the page body says what to do instead).
  if (!sync.counselorBotId || !sync.hasSchoolSites) return null;
  return (
    <div className="app-no-drag flex items-center gap-3">
      {running ? (
        <span className="flex items-center gap-2 text-body-sm text-muted-foreground" role="status">
          <Spinner />
          <Trans>Syncing…</Trans>
        </span>
      ) : sync.lastSyncedAt ? (
        <span className="text-body-sm text-muted-foreground">
          <Trans>Last synced {formatRelativeTime(sync.lastSyncedAt, now)}</Trans>
        </span>
      ) : null}
      <Button
        variant="secondary"
        disabled={running}
        onClick={() => syncNow.run(undefined)}
        data-testid="assignments-sync-now"
      >
        <RefreshCw data-icon="inline-start" />
        <Trans>Sync now</Trans>
      </Button>
    </div>
  );
}

/** What the sync needs from the student, if anything: a failure or a site waiting for sign-in. */
function SyncNotice({ sync, syncNow }: { sync: AssignmentSyncStatus; syncNow: SyncNow }) {
  const { t } = useLingui();
  if (syncNow.error)
    return <Notice tone="error">{errorText(syncNow.error, t`Could not start a sync.`)}</Notice>;
  if (sync.state === "failed")
    return (
      <Notice tone="error">
        {sync.reason ? (
          <Trans>The last sync failed: {sync.reason}</Trans>
        ) : (
          <Trans>The last sync failed. Try Sync now.</Trans>
        )}
      </Notice>
    );
  if (sync.state === "needs_sign_in")
    return (
      <Notice tone="warning">
        <span>
          {sync.reason ?? <Trans>A school site needs you to sign in.</Trans>}{" "}
          {sync.counselorBotId ? (
            <Link to={`/app/${sync.counselorBotId}`} className="text-link underline">
              <Trans>Open the Counselor</Trans>
            </Link>
          ) : null}
        </span>
      </Notice>
    );
  return null;
}

function Dashboard({
  dashboard,
  now,
  syncNow,
}: {
  dashboard: AssignmentDashboard;
  now: Date;
  syncNow: SyncNow;
}) {
  const { t } = useLingui();
  const { courses, assignments, sync } = dashboard;
  const navigate = useNavigate();
  const [tab, setTab] = useState<AssignmentTab>("upcoming");
  const [query, setQuery] = useState("");
  const [courseId, setCourseId] = useState<string | null>(null);
  // Remember the id, not the object, so the dialog shows fresh data after a re-read.
  const [openId, setOpenId] = useState<string | null>(null);

  const coursesById = useMemo(
    () => new Map(courses.map((course) => [course.id, course])),
    [courses],
  );

  // No school sites saved: the sync has nowhere to look.
  if (!sync.hasSchoolSites && !assignments.length) return <NoSchoolSites />;
  // Sites saved but never synced: offer the first sync.
  if (sync.state === "never" && !assignments.length)
    return <FirstSync sync={sync} syncNow={syncNow} />;

  const stats = dashboardStats(assignments, now);
  const best = nextUp(assignments, now);
  const course = courseId ? coursesById.get(courseId) : undefined;
  const inCourse = course ? assignments.filter((a) => a.courseId === course.id) : assignments;
  const rows = searchAssignments(assignmentsForTab(inCourse, tab, now), query, coursesById);
  const opened = openId ? assignments.find((a) => a.id === openId) : undefined;
  const open = (assignment: Assignment) => setOpenId(assignment.id);

  function buildStudyPlan() {
    if (!sync.counselorBotId) return;
    const key = composerDraftKey({ botId: sync.counselorBotId });
    // Drafts the request in the Counselor's message box; the student still presses send. A
    // draft they already started is kept as it is.
    if (!readComposerDraft(key).trim()) {
      replaceComposerDraft(key, t`Build today's study plan from my assignments.`, []);
    }
    navigate(`/app/${sync.counselorBotId}`);
  }

  return (
    <>
      <SyncNotice sync={sync} syncNow={syncNow} />
      <CourseCards
        summaries={courseSummaries(courses, assignments, now)}
        onViewCourse={(id) => {
          setCourseId(id);
          setTab("upcoming");
          setQuery("");
        }}
      />
      <StatTiles stats={stats} onPick={setTab} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="flex min-w-0 flex-col gap-6">
          {best ? (
            <NextUpCard
              next={best}
              course={coursesById.get(best.assignment.courseId)}
              now={now}
              onOpen={open}
            />
          ) : null}
          <AssignmentList
            rows={rows}
            tab={tab}
            onTabChange={setTab}
            overdueCount={stats.overdue}
            query={query}
            onQueryChange={setQuery}
            course={course}
            onClearCourse={() => setCourseId(null)}
            coursesById={coursesById}
            now={now}
            onOpen={open}
          />
        </div>
        <aside className="flex flex-col gap-4">
          <WeekCard assignments={assignments} coursesById={coursesById} now={now} onOpen={open} />
          {sync.counselorBotId ? <StudyPlanCard onBuild={buildStudyPlan} /> : null}
        </aside>
      </div>
      {opened ? (
        <AssignmentDetailDialog
          // A new key per assignment resets the form when another one is opened.
          key={opened.id}
          assignment={opened}
          course={coursesById.get(opened.courseId)}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </>
  );
}

function NoSchoolSites() {
  return (
    <Empty data-testid="assignments-no-sites">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <GraduationCap />
        </EmptyMedia>
        <EmptyTitle>
          <Trans>No school sites yet</Trans>
        </EmptyTitle>
        <EmptyDescription>
          <Trans>Add your school's sites so the Counselor can bring your assignments here.</Trans>
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Link to={SCHOOL_SITES_PATH} className={buttonVariants({ variant: "default" })}>
          <Trans>Add school sites</Trans>
        </Link>
      </EmptyContent>
    </Empty>
  );
}

function FirstSync({ sync, syncNow }: { sync: AssignmentSyncStatus; syncNow: SyncNow }) {
  const { t } = useLingui();
  return (
    <Empty data-testid="assignments-first-sync">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <RefreshCw />
        </EmptyMedia>
        <EmptyTitle>
          <Trans>Ready for your first sync</Trans>
        </EmptyTitle>
        <EmptyDescription>
          <Trans>The Counselor checks your school sites and brings your assignments here.</Trans>
        </EmptyDescription>
      </EmptyHeader>
      {sync.counselorBotId ? (
        <EmptyContent>
          <Button disabled={syncNow.pending} onClick={() => syncNow.run(undefined)}>
            <Trans>Sync now</Trans>
          </Button>
          {syncNow.error ? (
            <Notice tone="error">{errorText(syncNow.error, t`Could not start a sync.`)}</Notice>
          ) : null}
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
