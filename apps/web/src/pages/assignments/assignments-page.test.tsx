// @vitest-environment jsdom
import { i18n } from "@lingui/core";
import type { Assignment, AssignmentDashboard } from "@rakazo/contracts";
import { flush } from "@rakazo/core/test-async";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { act } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// A fake RPC client: every page and dialog call goes to these mocks instead of a server.
const assignments = vi.hoisted(() => ({
  list: vi.fn(),
  update: vi.fn(),
  syncStatus: vi.fn(),
  syncNow: vi.fn(),
  setCourseTutor: vi.fn(),
}));

vi.mock("../../lib/query/rpc", () => ({
  rpc: { assignments },
  rpcForSpace: () => ({ assignments }),
  createSpaceRpc: () => ({ assignments }),
  selectedSpaceId: () => null,
}));
// The Lingui macros compile away in the app; here `Trans` shows its English children as they are.
vi.mock("@lingui/react/macro", () => {
  const t = (parts: TemplateStringsArray, ...values: unknown[]) =>
    parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");
  return {
    useLingui: () => ({ t, i18n: { locale: "en" } }),
    Trans: ({ children }: { children: ReactNode }) => children,
  };
});

import { AssignmentDetailDialog } from "./assignment-detail-dialog";
import { AssignmentsPage } from "./assignments-page";

const stamp = "2026-12-01T00:00:00.000Z";
const homework: Assignment = {
  id: "assignment-1",
  courseId: "course-1",
  platform: "gradescope",
  platformName: "Gradescope",
  title: "Problem Set 14",
  type: "homework",
  // Always a few days ahead, so the page (which reads the real clock) lists it as upcoming.
  dueAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
  status: "not_started",
  completed: false,
  score: null,
  points: 10,
  url: "https://example.edu/assignments/14",
  firstSeenAt: stamp,
  lastSeenAt: stamp,
  lastSyncedAt: stamp,
  estimatedMinutes: 45,
  priority: "auto",
  notes: "",
  done: false,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  i18n.load("en", {});
  i18n.activate("en");
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const mock of Object.values(assignments)) mock.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>,
    ),
  );
  await act(flush);
}

function byTestId<T extends HTMLElement = HTMLElement>(testId: string): T {
  const found = document.querySelector<T>(`[data-testid="${testId}"]`);
  if (!found) throw new Error(`Missing element: ${testId}`);
  return found;
}

function button(name: string) {
  const found = [...document.querySelectorAll("button")].find(
    (item) => item.textContent === name || item.getAttribute("aria-label") === name,
  );
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}

async function click(target: HTMLElement) {
  await act(async () => target.click());
  await act(flush);
}

/** Types into a field the way React notices: set the DOM value, then fire an input event. */
async function type(target: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    const proto = Object.getPrototypeOf(target) as object;
    Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** The dialog's field labelled `label`, found through its label as a person would. */
function field<T extends HTMLElement>(label: string): T {
  const labelled = [...byTestId("assignment-detail").querySelectorAll("label")].find(
    (item) => item.textContent === label,
  );
  if (!labelled) throw new Error(`Missing field: ${label}`);
  return document.getElementById(labelled.htmlFor) as T;
}

it("saves only the student's own fields from the detail dialog", async () => {
  assignments.update.mockResolvedValue({ ...homework, estimatedMinutes: 90 });
  const onClose = vi.fn();
  await render(
    <AssignmentDetailDialog assignment={homework} course={undefined} onClose={onClose} />,
  );

  await type(field<HTMLInputElement>("Estimated minutes"), "90");
  await act(async () => byTestId("assignment-priority").click());
  const low = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent === "Low",
  );
  await click(low!);
  await type(field<HTMLTextAreaElement>("My notes"), "Start with question 3");
  await click(button("Save changes"));

  expect(assignments.update).toHaveBeenCalledTimes(1);
  expect(assignments.update.mock.calls[0]?.[0]).toEqual({
    assignmentId: "assignment-1",
    estimatedMinutes: 90,
    priority: "low",
    notes: "Start with question 3",
  });
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
});

it("marks an assignment done without touching its other fields", async () => {
  assignments.update.mockResolvedValue({ ...homework, done: true, completed: true });
  const onClose = vi.fn();
  await render(
    <AssignmentDetailDialog assignment={homework} course={undefined} onClose={onClose} />,
  );
  await click(button("Mark done"));
  expect(assignments.update.mock.calls[0]?.[0]).toEqual({
    assignmentId: "assignment-1",
    done: true,
  });
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
});

it("offers to undo done, and no button for work the platform shows submitted", async () => {
  const done = { ...homework, done: true, completed: true };
  await render(<AssignmentDetailDialog assignment={done} course={undefined} onClose={vi.fn()} />);
  expect(button("Mark not done")).toBeTruthy();
  const submitted = { ...homework, status: "submitted" as const, completed: true };
  await render(
    <AssignmentDetailDialog assignment={submitted} course={undefined} onClose={vi.fn()} />,
  );
  expect(() => button("Mark not done")).toThrow();
  expect(() => button("Mark done")).toThrow();
});

it("does not save an estimate that is not a whole number of minutes", async () => {
  await render(
    <AssignmentDetailDialog assignment={homework} course={undefined} onClose={vi.fn()} />,
  );
  await type(field<HTMLInputElement>("Estimated minutes"), "2.5");
  expect(button("Save changes").disabled).toBe(true);
});

it("does not save an estimate outside 1 to 1440 minutes", async () => {
  await render(
    <AssignmentDetailDialog assignment={homework} course={undefined} onClose={vi.fn()} />,
  );
  const minutes = field<HTMLInputElement>("Estimated minutes");
  for (const bad of ["0", "-5", "1441", "99999999999999999999"]) {
    await type(minutes, bad);
    expect(button("Save changes").disabled, bad).toBe(true);
  }
  for (const good of ["1", "1440", " 30 "]) {
    await type(minutes, good);
    expect(button("Save changes").disabled, good).toBe(false);
  }
});

it("clears the estimate when the box is emptied on purpose", async () => {
  assignments.update.mockResolvedValue(homework);
  await render(
    <AssignmentDetailDialog assignment={homework} course={undefined} onClose={vi.fn()} />,
  );
  await type(field<HTMLInputElement>("Estimated minutes"), "");
  await click(button("Save changes"));
  expect(assignments.update.mock.calls[0]?.[0]).toMatchObject({ estimatedMinutes: null });
});

it("does not erase the estimate when the box holds text the browser cannot read as a number", async () => {
  await render(
    <AssignmentDetailDialog assignment={homework} course={undefined} onClose={vi.fn()} />,
  );
  const minutes = field<HTMLInputElement>("Estimated minutes");
  // In a browser, typing "e" into a number box leaves value "" but flags badInput.
  Object.defineProperty(minutes, "validity", { value: { badInput: true }, configurable: true });
  await type(minutes, "");
  expect(button("Save changes").disabled).toBe(true);
  expect(assignments.update).not.toHaveBeenCalled();
});

it("keeps notes within the length the server accepts", async () => {
  await render(
    <AssignmentDetailDialog assignment={homework} course={undefined} onClose={vi.fn()} />,
  );
  expect(field<HTMLTextAreaElement>("My notes").maxLength).toBe(4000);
});

it("sends a student without a login to the Counselor", async () => {
  const empty: AssignmentDashboard = {
    courses: [],
    assignments: [],
    sync: {
      state: "never",
      reason: null,
      startedAt: null,
      lastSyncedAt: null,
      sites: [],
      hasSchoolSites: false,
      counselorBotId: "counselor-1",
    },
  };
  assignments.list.mockResolvedValue(empty);
  await render(<AssignmentsPage />);

  const emptyState = byTestId("assignments-no-sites");
  expect(emptyState.textContent).toContain("No school sites yet");
  expect(emptyState.querySelector("a")?.getAttribute("href")).toBe("/app/counselor-1");
  // Nothing to sync from yet, so the header offers no Sync now.
  expect(document.querySelector('[data-testid="assignments-sync-now"]')).toBeNull();
});

it("starts the first sync on opening, without a press", async () => {
  const sync = {
    state: "never",
    reason: null,
    startedAt: null,
    lastSyncedAt: null,
    sites: [],
    hasSchoolSites: true,
    counselorBotId: "counselor-1",
  } as const;
  assignments.list.mockResolvedValue({ courses: [], assignments: [], sync });
  assignments.syncNow.mockResolvedValue({ ...sync, state: "running" });
  await render(<AssignmentsPage />);

  expect(assignments.syncNow).toHaveBeenCalledTimes(1);
  expect(assignments.syncNow).toHaveBeenCalledWith(expect.objectContaining({ whenDue: true }));
  expect(byTestId("assignments-first-sync").textContent).toContain("Syncing your assignments");
});

it("shows a synced course, its next assignment and its row, and opens the row's details", async () => {
  assignments.list.mockResolvedValue({
    courses: [
      {
        id: "course-1",
        name: "Calculus",
        code: "MATH 101",
        term: "Fall 2026",
        platforms: [{ id: "gradescope", name: "Gradescope" }],
      },
    ],
    assignments: [homework],
    sync: {
      state: "done",
      reason: null,
      startedAt: stamp,
      lastSyncedAt: stamp,
      sites: [],
      hasSchoolSites: true,
      counselorBotId: "counselor-1",
    },
  } satisfies AssignmentDashboard);
  await render(<AssignmentsPage />);

  expect(byTestId("course-card").textContent).toContain("MATH 101, Gradescope");
  expect(byTestId("next-up").textContent).toContain("Problem Set 14");
  await click(byTestId("assignment-row"));
  expect(byTestId("assignment-detail").textContent).toContain("Problem Set 14");
});

it("names each site a partial sync missed, with when it last synced", async () => {
  const now = Date.now();
  const staleRead = new Date(now - 22 * 60 * 60 * 1000).toISOString();
  assignments.list.mockResolvedValue({
    courses: [],
    assignments: [homework],
    sync: {
      state: "partial",
      reason: null,
      startedAt: new Date(now - 5 * 60 * 1000).toISOString(),
      lastSyncedAt: staleRead,
      sites: [
        { name: "Gradescope", lastSyncedAt: new Date(now - 60 * 1000).toISOString(), synced: true },
        { name: "Brightspace", lastSyncedAt: staleRead, synced: false },
        { name: "school.example", lastSyncedAt: null, synced: false },
      ],
      hasSchoolSites: true,
      counselorBotId: "counselor-1",
    },
  } satisfies AssignmentDashboard);
  await render(<AssignmentsPage />);

  const notice = document.querySelector('[role="status"]');
  expect(notice?.textContent).toBe(
    "Not synced: Brightspace (last synced 22h ago) and school.example (never synced)",
  );
  expect(document.body.textContent).toContain("Last synced 22h ago");
});

const syncedDashboard = (rows: Assignment[]) =>
  ({
    courses: [],
    assignments: rows,
    sync: {
      state: "done",
      reason: null,
      startedAt: stamp,
      lastSyncedAt: stamp,
      sites: [],
      hasSchoolSites: true,
      counselorBotId: "counselor-1",
    },
  }) satisfies AssignmentDashboard;

it("marks an assignment done from its row without opening it", async () => {
  assignments.list.mockResolvedValue(syncedDashboard([homework]));
  assignments.update.mockResolvedValue({ ...homework, done: true, completed: true });
  await render(<AssignmentsPage />);

  await click(button("Mark done"));
  expect(assignments.update.mock.calls[0]?.[0]).toEqual({
    assignmentId: "assignment-1",
    done: true,
  });
  expect(document.querySelector('[data-testid="assignment-detail"]')).toBeNull();
});

it("offers Mark not done on done work and no row button on submitted work", async () => {
  const done = { ...homework, id: "done-1", title: "Done set", done: true, completed: true };
  const submitted = {
    ...homework,
    id: "sub-1",
    title: "Submitted set",
    status: "submitted" as const,
    completed: true,
  };
  assignments.list.mockResolvedValue(syncedDashboard([done, submitted]));
  await render(<AssignmentsPage />);
  await click(button("Completed"));

  expect(document.querySelectorAll('[aria-label="Mark not done"]')).toHaveLength(1);
  expect(document.querySelectorAll('[aria-label="Mark done"]')).toHaveLength(0);
});

it("names the course's tutor and saves the student's pick of another, or none", async () => {
  assignments.list.mockResolvedValue({
    courses: [
      {
        id: "course-1",
        name: "Calculus",
        code: null,
        term: null,
        platforms: [],
        tutorBotId: "tutor-1",
      },
    ],
    assignments: [homework],
    sync: {
      state: "done",
      reason: null,
      startedAt: stamp,
      lastSyncedAt: stamp,
      sites: [],
      hasSchoolSites: true,
      counselorBotId: "counselor-1",
    },
    tutors: [
      { id: "tutor-1", name: "Calculus Tutor" },
      { id: "tutor-2", name: "Study Buddy" },
    ],
  } satisfies AssignmentDashboard);
  assignments.setCourseTutor.mockResolvedValue({ ok: true });
  await render(<AssignmentsPage />);

  const reads = assignments.list.mock.calls.length;
  const picker = byTestId("course-tutor");
  expect(picker.textContent).toContain("Calculus Tutor");
  await act(async () => picker.click());
  const none = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent === "No tutor",
  );
  await click(none!);
  expect(assignments.setCourseTutor.mock.calls[0]?.[0]).toEqual({
    courseId: "course-1",
    botId: null,
  });
  await vi.waitFor(() => expect(assignments.list.mock.calls.length).toBeGreaterThan(reads));
});
