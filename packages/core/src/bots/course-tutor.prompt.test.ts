import { expect, it } from "vitest";
import { COURSE_TUTOR_INSTRUCTIONS } from "./course-tutor.prompt.js";

it("tells every course tutor how to draw", () => {
  for (const phrase of ["mermaid fence", "render_plot", "save_page", "matplotlib", "code_editor"]) {
    expect(COURSE_TUTOR_INSTRUCTIONS).toContain(phrase);
  }
});
