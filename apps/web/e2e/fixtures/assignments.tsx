import { I18nProvider } from "@lingui/react";
import type { Assignment, AssignmentCourse, AssignmentDashboard } from "@rakazo/contracts";
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { bootstrapI18n, i18n } from "../../src/lib/locale/i18n";
import { applyResolvedAppearance } from "../../src/lib/preferences/ui-appearance";
import { queryClient } from "../../src/lib/query/query";
import { AssignmentsPage } from "../../src/pages/assignments/assignments-page";
import "../../src/styles.css";

// The Assignments dashboard over made-up data, so its layout can be checked without a server.
// The view lives in the URL: ?scenario=full|many|empty|never|failed|signin|nosites&theme=light|dark

const params = new URLSearchParams(location.search);
const scenario = params.get("scenario") ?? "full";
applyResolvedAppearance(params.get("theme") === "light" ? "light" : "dark");

const HOUR = 3_600_000;
const stamp = new Date(Date.now() - 2 * HOUR).toISOString();

const COURSES: AssignmentCourse[] = [
  {
    id: "c-calc",
    name: "Multivariable Calculus and Differential Equations for Engineers (Honors Section)",
    code: "MATH-UA 122",
    term: "Fall 2026",
    platforms: [
      { id: "canvas", name: "Canvas" },
      { id: "webassign", name: "WebAssign" },
    ],
  },
  {
    id: "c-cs",
    name: "Data Structures",
    code: "CSCI-UA 102",
    term: "Fall 2026",
    platforms: [
      { id: "gradescope", name: "Gradescope" },
      { id: "canvas", name: "Canvas" },
    ],
  },
  {
    id: "c-chem",
    name: "General Chemistry II",
    code: null,
    term: null,
    platforms: [{ id: "pearson", name: "Pearson" }],
  },
  {
    id: "c-lit",
    name: "Introduction to Comparative Literature",
    code: "LIT 101",
    term: "Fall 2026",
    platforms: [{ id: "canvas", name: "Canvas" }],
  },
];

const PLATFORM_NAME: Record<string, string> = {
  canvas: "Canvas",
  gradescope: "Gradescope",
  webassign: "WebAssign",
  pearson: "Pearson",
};

const LONG_TITLE =
  "Problem Set 9: Lagrange multipliers, constrained optimization and the second derivative test on non-compact domains (extra credit included)";

type Spec = [
  title: string,
  courseIndex: number,
  hoursFromNow: number | null,
  status: Assignment["status"],
];

// Hours from now: negative is past due, null is no due date.
const SPECS: Spec[] = [
  ["Problem Set 7", 0, -50, "missing"],
  ["Lab report: titration", 2, -5, "not_started"],
  ["Reading response 3", 3, -30, "in_progress"],
  ["Quiz 4", 1, 2, "not_started"],
  ["Pearson Mastering: Chapter 14", 2, 6, "in_progress"],
  [LONG_TITLE, 0, 9, "not_started"],
  ["Linked list project", 1, 26, "not_started"],
  ["Essay draft", 3, 40, "not_started"],
  ["WebAssign 5.2", 0, 52, "not_started"],
  ["Midterm exam", 1, 100, "not_started"],
  ["Discussion post", 3, 120, "not_started"],
  ["Lab 6", 2, 160, "not_started"],
  ["Final project proposal", 1, 400, "not_started"],
  ["Final paper", 3, 700, "not_started"],
  ["Optional reading", 3, null, "unknown"],
  ["Office hours reflection", 1, null, "not_started"],
  ["Problem Set 6", 0, -200, "graded"],
  ["Quiz 3", 1, -150, "graded"],
  ["Lab 5", 2, -120, "submitted"],
  ["Reading response 2", 3, -300, "graded"],
];

function build(index: number, spec: Spec): Assignment {
  const [title, courseIndex, hours, status] = spec;
  const course = COURSES[courseIndex]!;
  const platform = course.platforms[index % course.platforms.length]!;
  const done = status === "submitted" || status === "graded";
  return {
    id: `a-${index}`,
    courseId: course.id,
    platform: platform.id,
    platformName: PLATFORM_NAME[platform.id] ?? platform.name,
    title,
    type: index % 3 === 0 ? "homework" : index % 3 === 1 ? "quiz" : "project",
    dueAt: hours === null ? null : new Date(Date.now() + hours * HOUR).toISOString(),
    status,
    completed: done,
    score: status === "graded" ? 8 + (index % 3) : null,
    points: index % 4 === 0 ? null : 10,
    url: "https://example.edu/assignment",
    firstSeenAt: stamp,
    lastSeenAt: stamp,
    lastSyncedAt: stamp,
    estimatedMinutes: index % 2 ? 45 : null,
    priority: index % 5 === 0 ? "high" : "auto",
    notes: "",
    done: false,
  };
}

function assignmentsFor(count: number): Assignment[] {
  return Array.from({ length: count }, (_, i) => build(i, SPECS[i % SPECS.length]!));
}

const SYNC_OK = {
  state: "done" as const,
  reason: null,
  startedAt: stamp,
  lastSyncedAt: stamp,
  sites: [],
  hasSchoolSites: true,
  counselorBotId: "bot-counselor",
};

function dashboardFor(name: string): AssignmentDashboard {
  switch (name) {
    case "many":
      return { courses: COURSES, assignments: assignmentsFor(400), sync: SYNC_OK };
    case "empty":
      return { courses: [], assignments: [], sync: SYNC_OK };
    case "never":
      return {
        courses: [],
        assignments: [],
        sync: { ...SYNC_OK, state: "never", lastSyncedAt: null, startedAt: null },
      };
    case "nosites":
      return {
        courses: [],
        assignments: [],
        sync: { ...SYNC_OK, state: "never", hasSchoolSites: false, counselorBotId: null },
      };
    case "failed":
      return {
        courses: COURSES,
        assignments: assignmentsFor(SPECS.length),
        sync: {
          ...SYNC_OK,
          state: "failed",
          reason: "Gradescope timed out while loading the course list, so nothing new was saved.",
        },
      };
    case "signin":
      return {
        courses: COURSES,
        assignments: assignmentsFor(SPECS.length),
        sync: {
          ...SYNC_OK,
          state: "needs_sign_in",
          reason: "Canvas needs you to sign in with Duo.",
        },
      };
    default:
      return { courses: COURSES, assignments: assignmentsFor(40), sync: SYNC_OK };
  }
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  if (url.pathname === "/rpc/assignments/list")
    return Response.json({ json: dashboardFor(scenario) });
  if (url.pathname.startsWith("/rpc/")) return Response.json({ json: [] });
  return realFetch(input, init);
};

await bootstrapI18n("en");
createRoot(document.getElementById("root")!).render(
  <I18nProvider i18n={i18n}>
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <div style={{ height: "100vh" }}>
          <AssignmentsPage />
        </div>
      </MemoryRouter>
    </QueryClientProvider>
  </I18nProvider>,
);
