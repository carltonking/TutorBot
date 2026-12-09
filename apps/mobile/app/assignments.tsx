import { useLingui } from "@lingui/react/macro";
import { useNow } from "@rakazo/chat-ui/hooks";
import type { Assignment, AssignmentDashboard } from "@rakazo/contracts";
import type { AssignmentSectionKey } from "@rakazo/core";
import { assignmentSections, dueDate } from "@rakazo/core";
import { fullDateTime, sitesNotSyncedLabel, statusLabel } from "@rakazo/i18n/assignments";
import { useIsFocused, useRouter } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text } from "react-native";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { LoadFailure } from "../components/ui/load-failure";
import { useSpaceChanges } from "../lib/api/roster-signals";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { formatActivityRelativeTime } from "../lib/inbox/activity";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";
import { deviceTimeZone } from "../lib/routines/routine";

/** The Dashboard: what is due, overdue and done, with when the school sites were last read. */
export default function AssignmentsScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const focused = useIsFocused();
  // Ticks once a minute so the sections stay right while the screen is open.
  const now = new Date(useNow(60_000));
  const read = rpcQuery("assignments/list");
  const list = useScreenQuery(read);
  const [pulling, setPulling] = useState(false);
  useSpaceChanges("assignments", () => list.refetch({ cancelRefetch: false }), focused);

  const syncNow = useSave({
    save: (_, send) => send("assignments/syncNow", { timezone: deviceTimeZone() }),
    stale: [read.queryKey],
  });
  const dashboard = list.data;
  const sync = dashboard?.sync;
  const running = sync?.state === "running" || syncNow.pending;
  // Without a Counselor nothing can run the sync, and without a login there is nothing to sync from.
  const canSync = Boolean(sync?.counselorBotId && sync.hasSchoolSites);
  useScreenHeader({
    title: t`Dashboard`,
    action: canSync ? { label: t`Sync now`, onPress: () => syncNow.run(), busy: running } : null,
  });

  const sectionLabels: Record<AssignmentSectionKey, string> = {
    overdue: t`Overdue`,
    upcoming: t`Upcoming`,
    no_date: t`No due date`,
    completed: t`Completed`,
  };

  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={
        <RefreshControl
          refreshing={pulling}
          tintColor={native.secondaryLabel}
          onRefresh={async () => {
            setPulling(true);
            try {
              await list.refetch();
            } finally {
              setPulling(false);
            }
          }}
        />
      }
    >
      {dashboard ? (
        <>
          <SyncNotice dashboard={dashboard} now={now} syncError={syncNow.error} />
          {assignmentSections(dashboard.assignments, now).map((section) => (
            <SettingsGroup key={section.key} label={sectionLabels[section.key]}>
              {section.assignments.map((assignment) => (
                <SettingsRow
                  key={assignment.id}
                  title={assignment.title}
                  detail={rowDetail(assignment, dashboard, t`No due date`)}
                  value={assignment.done ? t`Done` : statusLabel(assignment.status)}
                  chevron="right"
                  onPress={() =>
                    router.push({ pathname: "/assignment", params: { id: assignment.id } })
                  }
                />
              ))}
            </SettingsGroup>
          ))}
          {dashboard.assignments.length === 0 ? <Empty dashboard={dashboard} /> : null}
        </>
      ) : list.error ? (
        <LoadFailure
          message={errorText(list.error, t`Could not load your assignments.`)}
          onRetry={() => void list.refetch({ cancelRefetch: false })}
        />
      ) : (
        <ActivityIndicator color={native.secondaryLabel} />
      )}
    </ScrollView>
  );
}

/** The course and the due date, in the device's time zone. */
function rowDetail(assignment: Assignment, dashboard: AssignmentDashboard, noDueDate: string) {
  const course = dashboard.courses.find((c) => c.id === assignment.courseId);
  const due = dueDate(assignment);
  return [course?.name, due ? fullDateTime(due) : noDueDate].filter(Boolean).join("\n");
}

/** Last sync, the sites it missed, and a failure or sign-in the student has to act on. */
function SyncNotice({
  dashboard,
  now,
  syncError,
}: {
  dashboard: AssignmentDashboard;
  now: Date;
  syncError: Error | null;
}) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const { sync } = dashboard;
  const sites = sitesNotSyncedLabel(sync, now, formatActivityRelativeTime);
  const problem = syncError
    ? errorText(syncError, t`Could not start a sync.`)
    : sync.state === "failed"
      ? sync.reason
        ? t`The last sync failed: ${sync.reason}`
        : t`The last sync failed. Try Sync now.`
      : sync.state === "needs_sign_in"
        ? (sync.reason ?? t`A school site needs you to sign in.`)
        : null;
  return (
    <>
      {sync.state === "running" ? (
        <Text style={styles.note}>{t`Syncing…`}</Text>
      ) : sync.lastSyncedAt ? (
        <Text style={styles.note}>
          {t`Last synced ${formatActivityRelativeTime(sync.lastSyncedAt, now)}`}
        </Text>
      ) : null}
      {sites ? <Text style={styles.note}>{t`Not synced: ${sites}`}</Text> : null}
      {problem ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {problem}
        </Text>
      ) : null}
    </>
  );
}

function Empty({ dashboard }: { dashboard: AssignmentDashboard }) {
  const { t } = useLingui();
  const styles = useThemedStyles(createStyles);
  const { sync } = dashboard;
  if (!sync.hasSchoolSites)
    return (
      <>
        <Text style={styles.emptyTitle}>{t`No school sites yet`}</Text>
        <Text style={styles.note}>
          {t`Sign in to your school sites with the Counselor to bring your assignments here.`}
        </Text>
      </>
    );
  if (sync.state === "never" || sync.state === "running")
    return (
      <>
        <Text style={styles.emptyTitle}>{t`Syncing your assignments`}</Text>
        <Text style={styles.note}>
          {t`The Counselor is checking your school sites. They show up here as it finds them.`}
        </Text>
      </>
    );
  return <Text style={styles.note}>{t`Nothing coming up.`}</Text>;
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { padding: 16, gap: 16 },
    note: { color: native.secondaryLabel, fontSize: 15 },
    emptyTitle: { color: native.label, fontSize: 17, fontWeight: "600" },
    error: { color: mobileTokens().destructive },
  });
}
