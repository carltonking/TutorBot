import type { BrowserPageHtmlResult } from "@rakazo/adapter-kit";
import { isValidTimeZone } from "@rakazo/contracts";
import { redactSecrets } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { AssignmentSyncRun, AssignmentToolDeps } from "../../assignments/assignment-tools.js";
import {
  NO_PAGE_READER,
  reportAssignmentSync,
  saveAssignmentsFromPage,
  syncAssignmentsFromHtml,
} from "../../assignments/assignment-tools.js";
import {
  REPORT_ASSIGNMENT_SYNC_TOOL,
  SAVE_ASSIGNMENTS_TOOL,
  SAVE_COURSE_UPDATES_TOOL,
  SAVE_GRADE_WEIGHTS_TOOL,
  SYNC_ASSIGNMENTS_PAGE_TOOL,
} from "../../assignments/assignments.tool-definition.js";
import { classUpdateHooks } from "../../assignments/class-updates/class-updates.js";
import { saveCourseUpdatesFromPage } from "../../assignments/class-updates/course-updates-tool.js";
import { saveGradeWeights } from "../../assignments/grade-weights-tool.js";
import { PAGE_BROWSER_TIMED_OUT } from "../../computers/screens/computer-screens.js";
import type { RunContext } from "../assembly/run-context.js";
import { refusal } from "../turn/tool-refusal.js";
import type { ToolHandlers } from "./run-tool-gate.js";
import { screenBlocked } from "./run-tools-computer.js";

/**
 * The zone a page's dates are read in when the page names none: the learner's own, else the
 * zone of the routine running the sync (Sync now runs it too), else UTC.
 */
export async function syncTimeZone(
  prisma: Pick<PrismaClient, "user" | "routine">,
  run: { userId: string; routineId: string | null },
): Promise<string> {
  const user = await prisma.user.findUnique({
    where: { id: run.userId },
    select: { timezone: true },
  });
  if (user?.timezone && isValidTimeZone(user.timezone)) return user.timezone;
  const routine = run.routineId
    ? await prisma.routine.findUnique({ where: { id: run.routineId }, select: { timezone: true } })
    : null;
  return routine && isValidTimeZone(routine.timezone) ? routine.timezone : "UTC";
}

/**
 * The dashboard belongs to the bot's owner: only their own runs (a chat with them, or a routine
 * they set up) fill it, never a run another member or an outside message started.
 */
function syncRun(ctx: RunContext): AssignmentSyncRun | undefined {
  if (ctx.run.userId !== ctx.bot.userId) return undefined;
  return { owner: { spaceId: ctx.run.spaceId, userId: ctx.run.userId }, runId: ctx.runId };
}

const OWNER_ONLY = () =>
  refusal(
    "assignments_owner_only",
    "Only the learner's own chats and routines sync their assignments.",
  );

function toolDeps(ctx: RunContext, spaceId: string): AssignmentToolDeps {
  return {
    prisma: ctx.deps.prisma,
    changed: async () => {
      const publish = ctx.deps.events?.publishSpaceChange;
      if (publish) await bestEffort("signal assignments change", publish(spaceId, "assignments"));
    },
    classUpdates: classUpdateHooks(ctx.deps),
  };
}

/**
 * The page in front, read once more when the first read finds it still loading: a slow page (a
 * sign-in redirect, a heavy dashboard) keeps loading after a read times out, a navigation has not
 * settled, or the page browser says the document is not loaded yet.
 */
export async function readSlowPage(
  read: () => Promise<BrowserPageHtmlResult>,
): Promise<BrowserPageHtmlResult> {
  const page = await read();
  return "error" in page && stillLoading(page.error) ? read() : page;
}

function stillLoading(error: string): boolean {
  return (
    error.startsWith(PAGE_BROWSER_TIMED_OUT) ||
    error.startsWith("Navigation did not settle") ||
    error.includes("not loaded yet")
  );
}

/** The Assignments dashboard's sync tools (see assignments.tool-definition.ts). */
export const assignmentTools: ToolHandlers = {
  async [SYNC_ASSIGNMENTS_PAGE_TOOL](ctx, call) {
    const run = syncRun(ctx);
    if (!run) return OWNER_ONLY();
    const browser = ctx.providers.browser;
    if (!ctx.computer.pageBrowserAllowed) return call.finish({ error: NO_PAGE_READER });
    if (!browser.pageHtml || !ctx.tools.offered.some((tool) => tool.name === "browser_snapshot"))
      return call.finish({ error: "Your browser isn't available in this chat." });
    const blocked = await screenBlocked(ctx, true);
    if (blocked) return call.finish({ error: blocked });
    const computer = await ctx.computer.get("tool", call.name);
    const page = await readSlowPage(() => browser.pageHtml!(computer, {}, ctx.context));
    if ("error" in page) return call.finish({ error: page.error });
    ctx.state.pageUrl = page.url;
    ctx.state.pageUrlUncertain = false;
    const result = await syncAssignmentsFromHtml(
      toolDeps(ctx, run.owner.spaceId),
      run,
      // A page can echo a filled login, so the markup is scrubbed like any page result.
      {
        url: page.url,
        html: redactSecrets(page.html, [...ctx.secrets]),
        ...(page.note ? { note: page.note } : {}),
      },
      await syncTimeZone(ctx.deps.prisma, ctx.run),
    );
    return call.finish(result);
  },
  async [SAVE_ASSIGNMENTS_TOOL](ctx, call) {
    const run = syncRun(ctx);
    if (!run) return OWNER_ONLY();
    const items = Array.isArray(call.args.items) ? call.args.items : [];
    if (!items.length) return call.finish({ error: "items: add at least one assignment." });
    // Where the browser says it is, never an address the bot names: items are checked against it.
    // Without the page browser, or before it has said where it is, each item's own link is checked.
    const pageUrl = ctx.state.pageUrlUncertain ? undefined : ctx.state.pageUrl;
    const page = ctx.computer.pageBrowserAllowed && pageUrl ? { url: pageUrl } : undefined;
    return call.finish(
      await saveAssignmentsFromPage(toolDeps(ctx, run.owner.spaceId), run, page, items),
    );
  },
  async [SAVE_COURSE_UPDATES_TOOL](ctx, call) {
    const run = syncRun(ctx);
    if (!run) return OWNER_ONLY();
    const items = Array.isArray(call.args.items) ? call.args.items : [];
    if (!items.length) return call.finish({ error: "items: add at least one post." });
    const pageUrl = ctx.state.pageUrlUncertain ? undefined : ctx.state.pageUrl;
    const page = ctx.computer.pageBrowserAllowed && pageUrl ? { url: pageUrl } : undefined;
    return call.finish(
      await saveCourseUpdatesFromPage(
        { ...toolDeps(ctx, run.owner.spaceId), prisma: ctx.deps.prisma },
        run,
        page,
        items,
      ),
    );
  },
  async [SAVE_GRADE_WEIGHTS_TOOL](ctx, call) {
    const run = syncRun(ctx);
    if (!run) return OWNER_ONLY();
    return call.finish(await saveGradeWeights(toolDeps(ctx, run.owner.spaceId), run, call.args));
  },
  async [REPORT_ASSIGNMENT_SYNC_TOOL](ctx, call) {
    const run = syncRun(ctx);
    if (!run) return OWNER_ONLY();
    return call.finish(
      await reportAssignmentSync(toolDeps(ctx, run.owner.spaceId), run, call.args),
    );
  },
};
