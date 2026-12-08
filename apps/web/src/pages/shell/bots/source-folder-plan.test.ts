import type { BotSource } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { folderSourceName, groupSources, planFile } from "./source-folder-plan";

function source(id: string, name: string, size: number, createdAt: string): BotSource {
  return {
    id,
    botId: "bot",
    name,
    kind: "pdf",
    status: "ready",
    error: null,
    size,
    pageCount: 1,
    needsOcrPages: 0,
    createdAt,
  };
}

const file = { path: "Week 1/Lecture.pdf", size: 10, modified: 1 };
const name = "Course › Week 1 › Lecture.pdf";

describe("planning a folder sync", () => {
  it("keeps a file the bot already has and removes its extra copies", () => {
    const existing = [
      source("copy", name, 10, "2026-12-07T02:00:00Z"),
      source("first", name, 10, "2026-12-07T01:00:00Z"),
    ];
    expect(planFile(file, name, undefined, existing)).toMatchObject({
      kind: "keep",
      sourceId: "first",
      removeIds: ["copy"],
    });
  });

  it("uploads a changed file and removes the source it replaces", () => {
    const existing = [source("old", name, 10, "2026-12-07T01:00:00Z")];
    const before = { modified: 0, size: 10, sourceId: "old" };
    expect(planFile(file, name, before, existing)).toMatchObject({
      kind: "upload",
      removeIds: ["old"],
    });
  });

  it("replaces the source of a changed file whose name the server cleaned", () => {
    // The server stored "Course › Week 2 › Notes.pdf" for "Week  2/Notes.pdf" (double space).
    const stored = source("old", "Course › Week 2 › Notes.pdf", 10, "2026-12-07T01:00:00Z");
    const changed = { path: "Week  2/Notes.pdf", size: 12, modified: 5 };
    const before = { modified: 1, size: 10, sourceId: "old" };
    expect(
      planFile(changed, folderSourceName("Course", changed.path), before, [stored]),
    ).toMatchObject({ kind: "upload", removeIds: ["old"] });
  });

  it("leaves a file whose source the person removed", () => {
    const before = { modified: 1, size: 10, sourceId: "gone" };
    expect(planFile(file, name, before, [])).toMatchObject({ kind: "skip" });
  });
});

describe("grouping sources by folder", () => {
  it("gathers a folder's files and keeps a linked folder with none yet", () => {
    const { groups, loose } = groupSources(
      [source("a", name, 1, "x"), source("b", "Syllabus.pdf", 1, "x")],
      ["Empty"],
    );
    expect(groups.map((group) => [group.folder, group.sources.length])).toEqual([
      ["Empty", 0],
      ["Course", 1],
    ]);
    expect(loose.map((entry) => entry.id)).toEqual(["b"]);
  });
});
