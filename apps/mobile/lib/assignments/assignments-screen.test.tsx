import type { AssignmentDashboard } from "@rakazo/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import AssignmentScreen from "../../app/assignment";
import AssignmentsScreen from "../../app/assignments";

const NOW = new Date(2026, 11, 8, 10, 0);
const stamp = "2026-12-01T00:00:00.000Z";

const mocks = vi.hoisted(() => ({
  data: undefined as AssignmentDashboard | undefined,
  saves: [] as { save: (input: undefined, send: unknown) => unknown }[],
  openUrl: vi.fn(),
}));

function fakeAssignment(id: string, fields: Record<string, unknown> = {}) {
  return {
    id,
    courseId: "course-1",
    platform: "gradescope",
    platformName: "Example platform",
    title: `Fake task ${id}`,
    type: "homework",
    dueAt: null,
    status: "not_started",
    completed: false,
    score: null,
    points: null,
    url: "https://example.test/task",
    firstSeenAt: stamp,
    lastSeenAt: stamp,
    lastSyncedAt: stamp,
    estimatedMinutes: null,
    priority: "auto",
    notes: "",
    done: false,
    ...fields,
  };
}

function dashboard(overrides: Partial<AssignmentDashboard> = {}): AssignmentDashboard {
  return {
    courses: [{ id: "course-1", name: "Fake course", code: null, term: null, platforms: [] }],
    assignments: [],
    sync: {
      state: "done",
      reason: null,
      startedAt: null,
      lastSyncedAt: stamp,
      sites: [],
      hasSchoolSites: true,
      counselorBotId: "bot-1",
    },
    ...overrides,
  } as AssignmentDashboard;
}

vi.mock("@lingui/react/macro", () => ({
  useLingui: () => ({
    t: (text: TemplateStringsArray, ...values: unknown[]) =>
      text.reduce((all, part, index) => all + part + String(values[index] ?? ""), ""),
  }),
}));
vi.mock("@rakazo/chat-ui/hooks", () => ({ useNow: () => NOW.getTime() }));
vi.mock("@rakazo/i18n/assignments", () => ({
  fullDateTime: (date: Date) => `date ${date.getDate()}`,
  statusLabel: (status: string) => `status ${status}`,
  sitesNotSyncedLabel: (sync: { sites: { name: string; synced: boolean }[]; state: string }) =>
    sync.state === "partial"
      ? sync.sites
          .filter((site) => !site.synced)
          .map((site) => site.name)
          .join(", ")
      : null,
}));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useLocalSearchParams: () => ({ id: "a1" }),
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));
vi.mock("react-native", () => {
  const View = ({ children }: { children?: ReactNode }) => <div>{children}</div>;
  return {
    ActivityIndicator: () => <div role="progressbar" />,
    Linking: { openURL: mocks.openUrl },
    RefreshControl: () => null,
    ScrollView: View,
    StyleSheet: { create: (styles: unknown) => styles },
    Text: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
    View,
  };
});
vi.mock("../../components/native/native-action-button", () => ({
  NativeActionButton: ({ label }: { label: string }) => <button type="button">{label}</button>,
}));
vi.mock("../../components/settings/settings-group", () => ({
  SettingsGroup: ({ children, label }: { children?: ReactNode; label?: string }) => (
    <section aria-label={label}>{children}</section>
  ),
  SettingsRow: ({ title, detail, value }: { title: string; detail?: string; value?: string }) => (
    <div>{[title, detail, value].filter(Boolean).join(" | ")}</div>
  ),
}));
vi.mock("../../components/ui/load-failure", () => ({ LoadFailure: () => null }));
vi.mock("../api/roster-signals", () => ({ useSpaceChanges: () => undefined }));
vi.mock("../api/user-error", () => ({ errorText: (error: Error) => error.message }));
vi.mock("../appearance/appearance", () => ({ mobileTokens: () => ({}) }));
vi.mock("../inbox/activity", () => ({ formatActivityRelativeTime: () => "just now" }));
vi.mock("../layout/side-insets", () => ({ useSideInsets: () => ({}) }));
vi.mock("../native/native", () => ({
  native: {},
  useThemedStyles: <T,>(factory: () => T) => factory(),
}));
vi.mock("../navigation/screen-header", () => ({ useScreenHeader: () => undefined }));
vi.mock("../routines/routine", () => ({ deviceTimeZone: () => "Etc/UTC" }));
vi.mock("../query/query", () => ({
  rpcQuery: (proc: string) => ({ queryKey: [proc] }),
  useSave: (options: { save: (input: undefined, send: unknown) => unknown }) => {
    mocks.saves.push(options);
    return { pending: false, error: null, run: vi.fn() };
  },
}));
vi.mock("../query/screen-query", () => ({
  useScreenQuery: () => ({ data: mocks.data, error: null, refetch: vi.fn() }),
}));

beforeEach(() => {
  mocks.data = undefined;
  mocks.saves = [];
});

it("groups assignments into sections, shows a status it does not know, and names missed sites", () => {
  const base = dashboard();
  mocks.data = dashboard({
    assignments: [
      fakeAssignment("a1", { dueAt: new Date(2026, 11, 7, 12).toISOString() }),
      fakeAssignment("a2", { dueAt: new Date(2026, 11, 9, 12).toISOString() }),
      fakeAssignment("a3", { status: "excused" }),
      fakeAssignment("a4", { completed: true, status: "submitted" }),
    ] as AssignmentDashboard["assignments"],
    sync: {
      ...base.sync,
      state: "partial",
      sites: [{ name: "Fake site", lastSyncedAt: null, synced: false }],
    },
  });
  const html = renderToStaticMarkup(<AssignmentsScreen />);
  const order = ["Overdue", "Upcoming", "No due date", "Completed"].map((label) =>
    html.indexOf(`aria-label="${label}"`),
  );
  expect(order.every((at, index) => at >= 0 && (index === 0 || at > (order[index - 1] ?? 0)))).toBe(
    true,
  );
  expect(html).toContain("Fake task a1");
  expect(html).toContain("Fake course");
  expect(html).toContain("status excused");
  expect(html).toContain("Not synced: Fake site");
});

it("shows the empty state when no school site is connected", () => {
  mocks.data = dashboard({
    sync: { ...dashboard().sync, hasSchoolSites: false, state: "never", counselorBotId: null },
  });
  expect(renderToStaticMarkup(<AssignmentsScreen />)).toContain("No school sites yet");
});

it("offers the assignment's page and marks it done through the save's send", async () => {
  mocks.data = dashboard({
    assignments: [fakeAssignment("a1")] as AssignmentDashboard["assignments"],
  });
  const html = renderToStaticMarkup(<AssignmentScreen />);
  expect(html).toContain("Open assignment");
  expect(html).toContain("Mark done");
  const send = vi.fn();
  await mocks.saves[0]?.save(undefined, send);
  expect(send).toHaveBeenCalledWith("assignments/update", { assignmentId: "a1", done: true });
});
