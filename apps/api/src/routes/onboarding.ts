import { ORPCError } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import { signupSurveyAsksTeamSize } from "@rakazo/contracts";
import { collegeCounselorGreeting } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import { ensureCollegeCounselor } from "../account/college-counselor.js";
import { ensureFirstBot } from "../account/first-bot.js";
import {
  chooseFocus,
  dismissFocus,
  markAppConnected,
  promptFocus,
  startOnboarding,
} from "../account/onboarding.js";
import { counselorIntroPrompt } from "../bots/hidden-turns.prompt.js";
import { enqueueBotIntroRun } from "./bots.js";
import type { RouterContext } from "./context.js";

export function onboardingRoutes(ctx: RouterContext) {
  const { deps, onboardingDeps, repos, authed } = ctx;
  const firstBotDeps = {
    prisma: deps.prisma,
    createBot: repos.createBot,
    promptFocus: (actor: Actor, botId: string) => promptFocus(onboardingDeps, actor, botId),
  };
  return {
    onboarding: {
      signupSurvey: authed.onboarding.signupSurvey.handler(async ({ context, input }) => {
        const answers = {
          reason: input.reason || null,
          use: input.use ?? null,
          teamSize: signupSurveyAsksTeamSize(input.use) ? (input.teamSize ?? null) : null,
          source: input.source || null,
        };
        const saved = await deps.prisma.signupSurvey.upsert({
          where: { userId: context.actor.userId },
          create: { userId: context.actor.userId, ...answers },
          update: answers,
        });
        deps.analytics?.capture(
          context.actor.userId,
          {
            name: "signup_survey_answered",
            skipped: Object.values(answers).every((answer) => answer === null),
            ...(answers.use ? { use: answers.use } : {}),
            ...(answers.teamSize ? { teamSize: answers.teamSize } : {}),
          },
          // The first save's time keeps a resubmission a duplicate of the same event.
          { id: context.actor.userId, at: saved.createdAt },
        );
        return { ok: true as const };
      }),
      firstBot: authed.onboarding.firstBot.handler(async ({ context }) => {
        const botId = await ensureCollegeCounselor(deps.prisma, context.actor, repos.createBot);
        if (!botId) return ensureFirstBot(firstBotDeps, context.actor);
        // The Counselor opens with its introduction, greeting the learner by their account name.
        // A Counselor that already has a run has introduced itself, so this adds nothing then.
        const [counselor, user] = await Promise.all([
          repos.getBotView(context.actor, botId),
          deps.prisma.user.findUnique({
            where: { id: context.actor.userId },
            select: { name: true },
          }),
        ]);
        await enqueueBotIntroRun(
          deps,
          context.actor,
          counselor,
          counselorIntroPrompt(collegeCounselorGreeting(user?.name)),
        ).catch((error) => getLogger().error("start counselor introduction", error));
        return { botId };
      }),
      start: authed.onboarding.start.handler(async ({ context, input }) => {
        await startOnboarding(onboardingDeps, context.actor, input.botId);
        return { ok: true as const };
      }),
      promptFocus: authed.onboarding.promptFocus.handler(async ({ context, input }) => {
        await promptFocus(onboardingDeps, context.actor, input.botId);
        return { ok: true as const };
      }),
      choose: authed.onboarding.choose.handler(async ({ context, input }) => {
        await chooseFocus(onboardingDeps, context.actor, input.botId, input.optionId);
        return { ok: true as const };
      }),
      dismissFocus: authed.onboarding.dismissFocus.handler(async ({ context, input }) => {
        await dismissFocus(onboardingDeps, context.actor, input.botId);
        return { ok: true as const };
      }),
      appConnected: authed.onboarding.appConnected.handler(async ({ context, input }) => {
        await markAppConnected(
          onboardingDeps,
          context.actor,
          input.botId,
          input.provider,
          input.connectorId,
          input.threadId,
          input.messageId,
          input.organizationConnectionId,
        );
        return { ok: true as const };
      }),
    },
    integrationSetup: {
      get: authed.integrationSetup.get.handler(() => ({
        canConfigure: false,
        needsSetup: false,
        webUrl: new URL("/integrations/setup", deps.env.webOrigin).toString(),
        providers: [],
      })),
      save: authed.integrationSetup.save.handler(() => {
        throw new ORPCError("FORBIDDEN");
      }),
    },
  };
}
