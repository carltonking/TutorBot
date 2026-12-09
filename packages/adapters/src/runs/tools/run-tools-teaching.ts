import {
  ANSWER_RESULTS,
  conceptKey,
  diagnosticLimitRefusal,
  MAX_DIAGNOSTIC_PROBES,
  openQuestionSince,
  quizRefusal,
  SECURE_LEVEL,
} from "@rakazo/core";
import {
  claimBotConceptProbe,
  getBotConcept,
  markBotConceptTaught,
  openBotConceptQuestion,
  recordBotConceptAnswer,
  unrecordedBotConceptQuestion,
} from "@rakazo/db";
import { z } from "zod";
import {
  MARK_TAUGHT_TOOL,
  QUIZ_TOOL,
  RECORD_ANSWER_TOOL,
} from "../../tools/builtin-teaching.tool-definition.js";
import type { RunContext } from "../assembly/run-context.js";
import { argsError } from "../turn/tool-args.js";
import { refusal } from "../turn/tool-refusal.js";
import type { ToolHandlers } from "./run-tool-gate.js";

const Concept = z.string().trim().min(1).max(80);
const MarkTaughtSchema = z.object({ concept: Concept });
const QuizSchema = z.object({ concept: Concept, purpose: z.enum(["diagnostic", "practice"]) });
const RecordAnswerSchema = z.object({
  concept: Concept,
  result: z.enum(ANSWER_RESULTS),
  misconception: z.string().optional(),
});

function unavailable(ctx: RunContext, name: string) {
  return ctx.tools.offered.some((tool) => tool.name === name)
    ? undefined
    : refusal("teaching_unavailable", `${name} is only for a course tutor.`);
}

function conceptScope(ctx: RunContext) {
  return { spaceId: ctx.bot.spaceId, botId: ctx.bot.id };
}

function now(ctx: RunContext) {
  return ctx.deps.now?.() ?? new Date();
}

export const teachingTools: ToolHandlers = {
  async [MARK_TAUGHT_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, MARK_TAUGHT_TOOL);
    if (unoffered) return unoffered;
    const parsed = MarkTaughtSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const label = parsed.data.concept;
    const key = conceptKey(label);
    if (!key) return call.finish({ error: "Name the concept in words." });
    await markBotConceptTaught(ctx.deps.prisma, conceptScope(ctx), { key, label }, ctx.runId);
    return call.finish({ ok: true, concept: label });
  },
  /** Decides whether the card may be shown; the runtime shows it when this answers ok. */
  async [QUIZ_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, QUIZ_TOOL);
    if (unoffered) return unoffered;
    const parsed = QuizSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { concept: label, purpose } = parsed.data;
    const key = conceptKey(label);
    if (!key) return call.finish({ error: "Name the concept in words." });
    const { prisma } = ctx.deps;
    const scope = conceptScope(ctx);
    const [concept, unrecorded] = await Promise.all([
      getBotConcept(prisma, scope, key),
      unrecordedBotConceptQuestion(prisma, scope, openQuestionSince(now(ctx))),
    ]);
    const refused = quizRefusal({
      concept: label,
      purpose,
      unrecorded: unrecorded?.label,
      taught: Boolean(concept?.taughtAt),
      known: (concept?.level ?? 0) > 0,
      probeCount: concept?.probeCount ?? 0,
    });
    if (refused) return call.finish({ error: refused });
    if (
      purpose === "diagnostic" &&
      !(await claimBotConceptProbe(prisma, scope, { key, label }, MAX_DIAGNOSTIC_PROBES))
    ) {
      return call.finish({ error: diagnosticLimitRefusal(label) });
    }
    await openBotConceptQuestion(prisma, scope, { key, label });
    return call.finish({ ok: true });
  },
  async [RECORD_ANSWER_TOOL](ctx, call) {
    const unoffered = unavailable(ctx, RECORD_ANSWER_TOOL);
    if (unoffered) return unoffered;
    const parsed = RecordAnswerSchema.safeParse(call.args);
    if (!parsed.success) return call.finish({ error: argsError(parsed.error) });
    const { concept: label, result, misconception } = parsed.data;
    const key = conceptKey(label);
    if (!key) return call.finish({ error: "Name the concept in words." });
    const recorded = await recordBotConceptAnswer(
      ctx.deps.prisma,
      conceptScope(ctx),
      { key, label },
      { result, ...(misconception ? { misconception } : {}) },
      now(ctx),
    );
    return call.finish({
      ok: true,
      concept: recorded.label,
      secure: recorded.level >= SECURE_LEVEL,
      ...(recorded.dueAt ? { nextReview: recorded.dueAt.toISOString() } : {}),
    });
  },
};
