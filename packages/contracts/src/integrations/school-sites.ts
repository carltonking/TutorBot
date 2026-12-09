import { z } from "zod";

/** The learning platforms a student adds as a school site. Core's catalog names and describes each. */
export const SchoolPlatformId = z.enum([
  "canvas",
  "brightspace",
  "google_classroom",
  "moodle",
  "blackboard",
  "schoology",
  "sakai",
  "gradescope",
  "webassign",
  "cengage",
  "pearson",
  "other",
]);
export type SchoolPlatformId = z.infer<typeof SchoolPlatformId>;

/** A website login saved as one of the student's school sites: its platform and the page bots open. */
export const SchoolSite = z.object({
  platform: SchoolPlatformId,
  url: z.string().max(2048),
});
export type SchoolSite = z.infer<typeof SchoolSite>;
