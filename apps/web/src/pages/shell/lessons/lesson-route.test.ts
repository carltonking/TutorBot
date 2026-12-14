import { expect, it } from "vitest";
import { chatPath } from "./lesson-route";

it("opens an alert about a lesson in the lesson, not its tutor's own chat", () => {
  expect(chatPath({ botId: "tutor-1", lessonId: "lesson-7" })).toBe("/app/tutor-1/l/lesson-7");
  expect(chatPath({ botId: "tutor-1" })).toBe("/app/tutor-1");
});
