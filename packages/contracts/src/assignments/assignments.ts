import { z } from "zod";
import { Id, IsoDate } from "../ids.js";

/**
 * The sites an assignment can come from: the learning platforms a school site can be, plus the
 * homework platforms a course links to. Core's catalog names each one and lists its hosts.
 */
export const AssignmentPlatformId = z.enum([
  "canvas",
  "brightspace",
  "google_classroom",
  "moodle",
  "blackboard",
  "schoology",
  "sakai",
  "gradescope",
  "webassign",
  "mindtap",
  "cengage",
  "pearson",
  "connect",
  "aleks",
  "wileyplus",
  "zybooks",
  "top_hat",
  "achieve",
  "sapling",
  "perusall",
  "prairielearn",
  "edstem",
  "other",
]);
export type AssignmentPlatformId = z.infer<typeof AssignmentPlatformId>;

/**
 * What the platform itself says about the student's work. Submitted, graded and excused count as
 * complete, so the student never checks anything off by hand. Late is past due and still open:
 * the site still takes it, unlike missing.
 */
export const ASSIGNMENT_STATUSES = [
  "not_started",
  "in_progress",
  "submitted",
  "graded",
  "missing",
  "unknown",
  "late",
  "excused",
] as const;
export const AssignmentStatus = z.enum(ASSIGNMENT_STATUSES);
export type AssignmentStatus = z.infer<typeof AssignmentStatus>;

/** The statuses that mean the work is done. Excused is done without a grade. */
export const COMPLETED_ASSIGNMENT_STATUSES: ReadonlySet<AssignmentStatus> = new Set([
  "submitted",
  "graded",
  "excused",
]);

export function isCompletedAssignmentStatus(status: AssignmentStatus): boolean {
  return COMPLETED_ASSIGNMENT_STATUSES.has(status);
}

export const ASSIGNMENT_TYPES = [
  "homework",
  "quiz",
  "exam",
  "project",
  "reading",
  "discussion",
  "lab",
  "other",
] as const;
export const AssignmentType = z.enum(ASSIGNMENT_TYPES);
export type AssignmentType = z.infer<typeof AssignmentType>;

/** The student's own priority for an assignment; automatic lets the dashboard rank it. */
export const AssignmentPriority = z.enum(["auto", "high", "medium", "low"]);
export type AssignmentPriority = z.infer<typeof AssignmentPriority>;

export const ASSIGNMENT_NOTES_MAX_LENGTH = 4_000;
export const ASSIGNMENT_MINUTES_MAX = 1_440;

export const AssignmentSchema = z.object({
  id: Id,
  courseId: Id,
  platform: AssignmentPlatformId,
  /** The platform's name as users know it, sent by the server. */
  platformName: z.string(),
  title: z.string(),
  type: AssignmentType,
  dueAt: IsoDate.nullable(),
  status: AssignmentStatus,
  /** True when the platform shows it submitted or graded, or the student marked it done. */
  completed: z.boolean(),
  score: z.number().nullable(),
  points: z.number().nullable(),
  /** The assignment's own page on its platform. */
  url: z.string().nullable(),
  firstSeenAt: IsoDate,
  lastSeenAt: IsoDate,
  lastSyncedAt: IsoDate,
  // The student's own fields: a sync never changes these.
  estimatedMinutes: z.number().int().nullable(),
  priority: AssignmentPriority,
  notes: z.string(),
  /** The student marked it done. */
  done: z.boolean(),
});
export type Assignment = z.infer<typeof AssignmentSchema>;

export const AssignmentCourseSchema = z.object({
  id: Id,
  name: z.string(),
  /** The catalog code, such as "MATH-UA 122", when a platform shows one. */
  code: z.string().nullable(),
  /** The term, such as "Fall 2026", when a platform shows one. */
  term: z.string().nullable(),
  platforms: z.array(z.object({ id: AssignmentPlatformId, name: z.string() })),
  /** The course tutor that manages the class; null when the Counselor speaks for it. */
  tutorBotId: Id.nullable().optional(),
});
export type AssignmentCourse = z.infer<typeof AssignmentCourseSchema>;

/** A course tutor the student can pick to manage a class. */
export const AssignmentTutorSchema = z.object({ id: Id, name: z.string() });
export type AssignmentTutor = z.infer<typeof AssignmentTutorSchema>;

/**
 * Where the assignment sync is. `done` means the last sync read every site it covers, `partial`
 * some of them and `failed` none. `needs_sign_in` means a site asked for the student (a login,
 * Duo or another check) and the Counselor is waiting in its chat.
 */
export const AssignmentSyncState = z.enum([
  "never",
  "running",
  "done",
  "partial",
  "failed",
  "needs_sign_in",
]);
export type AssignmentSyncState = z.infer<typeof AssignmentSyncState>;

/** A site the sync covers: a saved school site, or a homework platform the last sync read. */
export const AssignmentSyncSiteSchema = z.object({
  /** The platform's name, or the site's address for a school site of another kind. */
  name: z.string(),
  /** When a sync last read it, or null when none has. */
  lastSyncedAt: IsoDate.nullable(),
  /** The latest sync read it. */
  synced: z.boolean(),
});
export type AssignmentSyncSite = z.infer<typeof AssignmentSyncSiteSchema>;

export const AssignmentSyncStatusSchema = z.object({
  state: AssignmentSyncState,
  /** Why it failed or what needs the student, in the bot's words. */
  reason: z.string().nullable(),
  startedAt: IsoDate.nullable(),
  /** When every site the sync covers was last read: the oldest of their reads. */
  lastSyncedAt: IsoDate.nullable(),
  sites: z.array(AssignmentSyncSiteSchema),
  /** The Counselor has a login to sync with: a saved school site or a login it saved in chat. */
  hasSchoolSites: z.boolean(),
  /** The Counselor that runs the sync, and its chat, when the Space has one. */
  counselorBotId: Id.nullable(),
});
export type AssignmentSyncStatus = z.infer<typeof AssignmentSyncStatusSchema>;

export const AssignmentDashboardSchema = z.object({
  courses: z.array(AssignmentCourseSchema),
  assignments: z.array(AssignmentSchema),
  sync: AssignmentSyncStatusSchema,
  /** The student's course tutors, for the picker that sets who manages a course. */
  tutors: z.array(AssignmentTutorSchema).optional(),
});
export type AssignmentDashboard = z.infer<typeof AssignmentDashboardSchema>;

/** The student picks the tutor that manages a course, or none so the Counselor speaks for it. */
export const SetCourseTutorInput = z.object({
  courseId: Id,
  botId: Id.nullable(),
});
export type SetCourseTutorInput = z.infer<typeof SetCourseTutorInput>;

/** The fields a student edits. Everything else comes from the platform. */
export const UpdateAssignmentInput = z.object({
  assignmentId: Id,
  estimatedMinutes: z.number().int().min(1).max(ASSIGNMENT_MINUTES_MAX).nullable().optional(),
  priority: AssignmentPriority.optional(),
  notes: z.string().max(ASSIGNMENT_NOTES_MAX_LENGTH).optional(),
  done: z.boolean().optional(),
});
export type UpdateAssignmentInput = z.infer<typeof UpdateAssignmentInput>;

/** The bot tools that sync the dashboard. They write only the dashboard, never a school site. */
export const ASSIGNMENT_TOOL_NAMES = [
  "sync_assignments_page",
  "save_assignments",
  "save_course_updates",
  "report_assignment_sync",
] as const;

/** What a course posts besides assignments, as the sync saves it for class updates. */
export const COURSE_UPDATE_KINDS = ["announcement", "material", "syllabus", "message"] as const;
export type CourseUpdateKind = (typeof COURSE_UPDATE_KINDS)[number];

export function isCourseUpdateKind(value: string): value is CourseUpdateKind {
  return (COURSE_UPDATE_KINDS as readonly string[]).includes(value);
}
