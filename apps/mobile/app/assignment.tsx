import { useLingui } from "@lingui/react/macro";
import { dueDate, safeAssignmentUrl } from "@rakazo/core";
import { fullDateTime, statusLabel } from "@rakazo/i18n/assignments";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { Linking, ScrollView, StyleSheet, Text } from "react-native";
import { NativeActionButton } from "../components/native/native-action-button";
import { SettingsGroup, SettingsRow } from "../components/settings/settings-group";
import { useSpaceChanges } from "../lib/api/roster-signals";
import { errorText } from "../lib/api/user-error";
import { mobileTokens } from "../lib/appearance/appearance";
import { formatActivityRelativeTime } from "../lib/inbox/activity";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useThemedStyles } from "../lib/native/native";
import { useScreenHeader } from "../lib/navigation/screen-header";
import { rpcQuery, useSave } from "../lib/query/query";
import { useScreenQuery } from "../lib/query/screen-query";

/** One assignment from the Dashboard: what the platform says, its page, and Mark done. */
export default function AssignmentScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const { id = "" } = useLocalSearchParams<{ id?: string }>();
  const sideInsets = useSideInsets();
  const styles = useThemedStyles(createStyles);
  const focused = useIsFocused();
  const read = rpcQuery("assignments/list");
  const list = useScreenQuery(read, { enabled: Boolean(id) });
  useSpaceChanges("assignments", () => list.refetch({ cancelRefetch: false }), focused);

  const assignment = list.data?.assignments.find((a) => a.id === id);
  const course = list.data?.courses.find((c) => c.id === assignment?.courseId);
  const markDone = useSave({
    save: (_, send) => send("assignments/update", { assignmentId: id, done: !assignment?.done }),
    stale: [read.queryKey],
    onSaved: () => router.back(),
    closesScreen: true,
  });
  useScreenHeader({ title: assignment?.title ?? "" });
  if (!assignment) return null;

  const due = dueDate(assignment);
  const url = safeAssignmentUrl(assignment.url);
  const score =
    assignment.score !== null && assignment.points !== null
      ? `${assignment.score} / ${assignment.points}`
      : assignment.points !== null
        ? t`${assignment.points} points`
        : t`Not graded yet`;

  return (
    <ScrollView
      style={[styles.screen, sideInsets]}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <SettingsGroup>
        <SettingsRow
          title={due ? fullDateTime(due) : t`No due date`}
          detail={[assignment.platformName, course?.name].filter(Boolean).join(", ")}
        />
        <SettingsRow title={t`Status`} value={statusLabel(assignment.status)} />
        <SettingsRow title={t`Score`} value={score} />
      </SettingsGroup>
      {markDone.error ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {errorText(markDone.error, t`Could not save your changes.`)}
        </Text>
      ) : null}
      {url ? (
        <NativeActionButton
          label={t`Open assignment`}
          prominence="secondary"
          onPress={() => void Linking.openURL(url)}
        />
      ) : null}
      {/* Work the platform already shows submitted or graded needs no button. */}
      {assignment.done || !assignment.completed ? (
        <NativeActionButton
          label={assignment.done ? t`Mark not done` : t`Mark done`}
          busy={markDone.pending}
          onPress={() => markDone.run()}
        />
      ) : null}
      <Text style={styles.note}>
        {t`Last synced ${formatActivityRelativeTime(assignment.lastSyncedAt)}`}
      </Text>
    </ScrollView>
  );
}

function createStyles() {
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: native.groupedPage },
    content: { padding: 16, gap: 16 },
    note: { color: native.secondaryLabel, fontSize: 13 },
    error: { color: mobileTokens().destructive },
  });
}
