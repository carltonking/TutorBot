import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createSourceFolders } from "./source-folders.js";

const made: string[] = [];
function folder() {
  const dir = mkdtempSync(path.join(tmpdir(), "source-folders-"));
  made.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(picked: string) {
  let origin = "https://app.example";
  const folders = createSourceFolders({
    userDataDir: folder(),
    origin: () => origin,
    chooseFolder: async () => picked,
    notify: () => {},
  });
  return { folders, switchTo: (next: string) => (origin = next) };
}

describe("linked source folders", () => {
  it("lists readable files, including ones added after linking", async () => {
    const picked = folder();
    writeFileSync(path.join(picked, "Lecture 1.pdf"), "a");
    writeFileSync(path.join(picked, ".hidden.pdf"), "a");
    writeFileSync(path.join(picked, "notes.exe"), "a");
    const { folders } = setup(picked);
    const linked = (await folders.link("bot-a", "space-a"))!;
    mkdirSync(path.join(picked, "Week 2"));
    writeFileSync(path.join(picked, "Week 2", "Lecture 2.pptx"), "b");
    const files = await folders.files(linked.id);
    expect(files!.map((file) => file.path).sort()).toEqual([
      "Lecture 1.pdf",
      "Week 2/Lecture 2.pptx",
    ]);
    expect(await folders.read(linked.id, "Week 2/Lecture 2.pptx")).toBe(
      Buffer.from("b").toString("base64"),
    );
    folders.close();
  });

  it("never reads outside the picked folder", async () => {
    const picked = folder();
    const outside = folder();
    writeFileSync(path.join(outside, "secret.txt"), "s");
    symlinkSync(path.join(outside, "secret.txt"), path.join(picked, "link.txt"));
    const { folders } = setup(picked);
    const linked = (await folders.link("bot-a", "space-a"))!;
    expect(await folders.read(linked.id, `../${path.basename(outside)}/secret.txt`)).toBeNull();
    expect(await folders.read(linked.id, "link.txt")).toBeNull();
    folders.close();
  });

  it("lists a linked file that leads inside the folder, and never one that leads outside", async () => {
    const picked = folder();
    const outside = folder();
    writeFileSync(path.join(picked, "Syllabus.pdf"), "s");
    writeFileSync(path.join(outside, "private.pdf"), "p");
    symlinkSync(path.join(picked, "Syllabus.pdf"), path.join(picked, "Syllabus copy.pdf"));
    symlinkSync(path.join(outside, "private.pdf"), path.join(picked, "private.pdf"));
    // A link back to the folder itself must not trap the walk in a loop.
    symlinkSync(picked, path.join(picked, "loop"));
    const { folders } = setup(picked);
    const linked = (await folders.link("bot-a", "space-a"))!;
    expect((await folders.files(linked.id))!.map((file) => file.path)).toEqual([
      "Syllabus copy.pdf",
      "Syllabus.pdf",
    ]);
    folders.close();
  });

  it("links a folder reached again through a link to it as the same folder", async () => {
    const picked = folder();
    const alias = path.join(folder(), "alias");
    symlinkSync(picked, alias);
    let choice = picked;
    const folders = createSourceFolders({
      userDataDir: folder(),
      origin: () => "https://app.example",
      chooseFolder: async () => choice,
      notify: () => {},
    });
    const first = await folders.link("bot-a", "space-a");
    choice = alias;
    expect(await folders.link("bot-a", "space-a")).toEqual(first);
    expect(await folders.list()).toHaveLength(1);
    folders.close();
  });

  it("keeps every removal when several folders are removed at once", async () => {
    const userDataDir = folder();
    const picks = [folder(), folder(), folder()];
    let next = 0;
    const open = () =>
      createSourceFolders({
        userDataDir,
        origin: () => "https://app.example",
        chooseFolder: async () => picks[next++]!,
        notify: () => {},
      });
    const folders = open();
    const linked = [];
    for (const _ of picks) linked.push((await folders.link("bot-a", "space-a"))!);
    // Two removals at the same moment, as when two folder rows are removed quickly.
    expect(
      await Promise.all([folders.unlink(linked[0]!.id), folders.unlink(linked[1]!.id)]),
    ).toEqual([true, true]);
    folders.close();
    // What was saved, as the app reads it after a restart.
    const reopened = open();
    expect((await reopened.list()).map((entry) => entry.id)).toEqual([linked[2]!.id]);
    reopened.close();
  });

  it("hides a folder from pages of another server", async () => {
    const { folders, switchTo } = setup(folder());
    const linked = (await folders.link("bot-a", "space-a"))!;
    switchTo("https://other.example");
    expect(await folders.list()).toEqual([]);
    expect(await folders.files(linked.id)).toBeNull();
    folders.close();
  });
});
