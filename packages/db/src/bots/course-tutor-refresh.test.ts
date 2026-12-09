import { COURSE_TUTOR_VISUALS, withCurrentTutorGuidance } from "@rakazo/core";
import { describe, expect, it, vi } from "vitest";
import { saveCurrentTutorGuidance, TUTOR_METHOD_UPDATE_REASON } from "./course-tutor-refresh.js";

const olderTutor = "You are a tutor for one course or independent subject. Teach the fake course.";

function fakePrisma(stored: Record<string, string>) {
  const history: Array<{ botId: string; reason: string }> = [];
  const tx = {
    $queryRaw: vi.fn(async () => []),
    bot: {
      findUniqueOrThrow: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        instructions: stored[where.id],
        instructionHistory: [],
      })),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: string };
          data: { instructions: string; instructionHistory: Array<{ reason: string }> };
        }) => {
          stored[where.id] = data.instructions;
          history.push({ botId: where.id, reason: data.instructionHistory[0]!.reason });
        },
      ),
    },
  };
  const prisma = { $transaction: (work: (client: typeof tx) => unknown) => work(tx) };
  return { prisma: prisma as never, history };
}

describe("saveCurrentTutorGuidance", () => {
  it("saves what a tutor's run uses, so the settings show and edit that text", async () => {
    const stored = { tutor: olderTutor, other: "Plan my week." };
    const { prisma, history } = fakePrisma(stored);

    const changed = await saveCurrentTutorGuidance(prisma, [
      { id: "tutor", instructions: olderTutor },
      { id: "other", instructions: "Plan my week." },
    ]);

    expect(changed).toBe(true);
    expect(stored.tutor).toBe(withCurrentTutorGuidance(olderTutor));
    expect(stored.tutor).toContain(COURSE_TUTOR_VISUALS);
    expect(stored.other).toBe("Plan my week.");
    expect(history).toEqual([{ botId: "tutor", reason: TUTOR_METHOD_UPDATE_REASON }]);
  });

  it("keeps an edit saved since the tutor was read", async () => {
    const stored = { tutor: `${olderTutor} Edited.` };
    const { prisma, history } = fakePrisma(stored);

    expect(
      await saveCurrentTutorGuidance(prisma, [{ id: "tutor", instructions: olderTutor }]),
    ).toBe(false);
    expect(stored.tutor).toBe(`${olderTutor} Edited.`);
    expect(history).toEqual([]);
  });

  it("leaves a tutor whose text is already what runs", async () => {
    const current = withCurrentTutorGuidance(olderTutor);
    const { prisma } = fakePrisma({ tutor: current });
    expect(await saveCurrentTutorGuidance(prisma, [{ id: "tutor", instructions: current }])).toBe(
      false,
    );
  });
});
