import type { ConnectorTool } from "@rakazo/adapter-kit";
import {
  ASSIGNMENT_STATUSES,
  ASSIGNMENT_TYPES,
  AssignmentPlatformId,
  COURSE_UPDATE_KINDS,
  GRADE_CATEGORIES_MAX,
  GRADE_SCALE_MAX,
  GRADE_TITLE_WORDS_MAX,
} from "@rakazo/contracts";
import { ASSIGNMENT_PLATFORMS } from "@rakazo/core";

export const SYNC_ASSIGNMENTS_PAGE_TOOL = "sync_assignments_page";
export const SAVE_ASSIGNMENTS_TOOL = "save_assignments";
export const REPORT_ASSIGNMENT_SYNC_TOOL = "report_assignment_sync";
export const SAVE_COURSE_UPDATES_TOOL = "save_course_updates";
export const SAVE_GRADE_WEIGHTS_TOOL = "save_grade_weights";

/** The most assignments one save_assignments call takes: a long list is saved in parts. */
export const SAVE_ASSIGNMENTS_MAX_ITEMS = 100;

/** The homework platforms saved from without being a school site: each has hosts every school shares. */
const HOMEWORK_PLATFORM_NAMES = ASSIGNMENT_PLATFORMS.filter((platform) => platform.hosts.length)
  .map((platform) => platform.name)
  .join(", ");

/**
 * The learner's Assignments dashboard. Deferred (found with find_tool): only an assignment sync
 * needs them. They write only the dashboard and never act on the sites.
 */
export const assignmentTools: ConnectorTool[] = [
  {
    name: SYNC_ASSIGNMENTS_PAGE_TOOL,
    description:
      "Save the assignment list open in your browser to the learner's Assignments dashboard, read by the built-in reader for Canvas, Brightspace, Moodle, Blackboard, Sakai, Schoology, Google Classroom, Gradescope, WebAssign, MindTap, Cengage and Pearson lists. Open a course's assignment list first. A warning may name a page with fuller data to open and read next. If it says the page isn't one it reads, read the page and use save_assignments.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: SAVE_ASSIGNMENTS_TOOL,
    description: `Save assignments you read on the page open in your browser to the learner's Assignments dashboard. The page must be on one of their saved school sites or a homework platform: ${HOMEWORK_PLATFORM_NAMES}. Each needs a link to its own page on that site. Copy each title as the site shows it, adding nothing. Save an item without a due date only when it names a concrete piece of work to hand in or take. Status as the site shows it; submitted and graded count as done. Up to ${SAVE_ASSIGNMENTS_MAX_ITEMS} per call. Items you leave out are kept.`,
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: SAVE_ASSIGNMENTS_MAX_ITEMS,
          items: {
            type: "object",
            properties: {
              course: { type: "string", maxLength: 200, description: "Course name" },
              course_code: { type: "string", maxLength: 40, description: 'Such as "MATH-UA 122"' },
              term: { type: "string", maxLength: 40, description: 'Such as "Fall 2026"' },
              title: { type: "string", maxLength: 300 },
              type: { type: "string", enum: [...ASSIGNMENT_TYPES] },
              due_at: {
                type: "string",
                description: "ISO 8601 with offset; leave out when none is shown",
              },
              status: { type: "string", enum: [...ASSIGNMENT_STATUSES] },
              score: { type: "number" },
              points: { type: "number", description: "Points possible" },
              url: { type: "string", maxLength: 2048, description: "The assignment's own page" },
            },
            required: ["course", "title", "status", "url"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    name: SAVE_COURSE_UPDATES_TOOL,
    description: `Save what a course posted besides assignments, read on the page open in your browser: announcements, new course materials, the syllabus and instructor messages, so the learner's class tutor can tell them. Same sites as save_assignments, for a course already on their dashboard. Copy each title as the site shows it, adding nothing. Give posted_at and edited_at only when the page shows them. Up to ${SAVE_ASSIGNMENTS_MAX_ITEMS} per call. Items you leave out are kept.`,
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          maxItems: SAVE_ASSIGNMENTS_MAX_ITEMS,
          items: {
            type: "object",
            properties: {
              course: { type: "string", maxLength: 200, description: "Course name" },
              course_code: { type: "string", maxLength: 40 },
              kind: { type: "string", enum: [...COURSE_UPDATE_KINDS] },
              title: { type: "string", maxLength: 300 },
              url: {
                type: "string",
                maxLength: 2048,
                description: "Its own page, when it has one",
              },
              posted_at: { type: "string", description: "ISO 8601 with offset" },
              edited_at: { type: "string", description: "ISO 8601 with offset" },
            },
            required: ["course", "kind", "title"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    name: SAVE_GRADE_WEIGHTS_TOOL,
    description:
      "Save how a course's syllabus weighs its grade, so the learner's dashboard shows their current grade. For a course already on their dashboard. Each category is the syllabus's label and percent, with rules for which assignments count in it: an assignment must match every rule given and any value within a rule, and title_words match words in its title by their start, case ignored. An assignment counts in the first category it matches, so list narrower ones first. A category no site scores, such as participation, takes no rules. Percents add up to 100. Give scale only when the syllabus has a letter scale. Send no categories when the syllabus gives no weights. Saving again replaces the course's weights.",
    inputSchema: {
      type: "object",
      properties: {
        course: { type: "string", maxLength: 200, description: "Course name" },
        course_code: { type: "string", maxLength: 40 },
        source_title: {
          type: "string",
          maxLength: 300,
          description: "The syllabus page or file's title",
        },
        source_url: { type: "string", maxLength: 2048 },
        categories: {
          type: "array",
          maxItems: GRADE_CATEGORIES_MAX,
          items: {
            type: "object",
            properties: {
              label: { type: "string", maxLength: 80 },
              percent: { type: "number" },
              platforms: {
                type: "array",
                items: { type: "string", enum: [...AssignmentPlatformId.options] },
              },
              types: { type: "array", items: { type: "string", enum: [...ASSIGNMENT_TYPES] } },
              title_words: {
                type: "array",
                maxItems: GRADE_TITLE_WORDS_MAX,
                items: { type: "string", maxLength: 60 },
              },
            },
            required: ["label", "percent"],
          },
        },
        scale: {
          type: "array",
          maxItems: GRADE_SCALE_MAX,
          items: {
            type: "object",
            properties: {
              letter: { type: "string", maxLength: 4 },
              min: { type: "number", description: "Lowest percent for the letter" },
            },
            required: ["letter", "min"],
          },
        },
      },
      required: ["course", "source_title", "categories"],
    },
  },
  {
    name: REPORT_ASSIGNMENT_SYNC_TOOL,
    description:
      "End an assignment sync on the learner's dashboard. The dashboard decides done or partial from the sites read and names any left, so report done unless no site could be read (failed) or a site still needs the learner to sign in (needs_sign_in). A done with sites or courses left unread comes back with them to read; report done again with a reason only for those you can't. For failed, needs_sign_in and such a done, reason is one short sentence to the learner naming the site and what they can do, in plain words: no tool or reader names, not in the first person.",
    inputSchema: {
      type: "object",
      properties: {
        outcome: { type: "string", enum: ["done", "failed", "needs_sign_in"] },
        reason: { type: "string", maxLength: 300 },
      },
      required: ["outcome"],
    },
  },
];

export const ASSIGNMENT_TOOL_NAME_SET: ReadonlySet<string> = new Set(
  assignmentTools.map((tool) => tool.name),
);
