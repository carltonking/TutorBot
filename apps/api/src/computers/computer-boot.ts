import { randomUUID } from "node:crypto";
import {
  ensureComputerWorkspaceLayout,
  provisionComputer,
  releaseComputerExecutionLease,
  scheduleComputerSleep,
  screenLeaseIdForRun,
  wakeableComputerRef,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import type { createRepos } from "@rakazo/db";
import { isRecordNotFound, parseComputerMode } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import type { RouterDeps } from "../router.js";
import { computerContext } from "../routes/shared.js";
import { acquireBootLease, clearGoneSandbox } from "./computer-control.js";

type BotWithComputer = Awaited<ReturnType<ReturnType<typeof createRepos>["getBot"]>> & {
  computer: NonNullable<Awaited<ReturnType<ReturnType<typeof createRepos>["getBot"]>>["computer"]>;
};

/**
 * Starts a bot's computer, or checks that a running one still answers, as the person's Start
 * does. A computer found gone is started afresh.
 */
export async function bootBotComputer(deps: RouterDeps, actor: Actor, bot: BotWithComputer) {
  if (bot.computer.state === "running" && bot.computer.providerRef) {
    try {
      await ensureComputerWorkspaceLayout(
        deps.sandbox,
        await wakeableComputerRef(deps.prisma, bot.computer),
        parseComputerMode(bot.computer.scope),
        bot.id,
        computerContext(actor, bot.id, "boot"),
      );
      scheduleComputerSleep(deps.jobs, bot.computer.id);
      return;
    } catch (error) {
      await clearGoneSandbox(deps, bot.computer, error);
    }
  }
  const ctx = computerContext(actor, bot.id, "boot");
  const manualRunId = `boot:${randomUUID()}`;
  const lease = await acquireBootLease(deps.prisma, {
    computerId: bot.computer.id,
    runId: manualRunId,
    botId: bot.id,
  });
  const computerId = bot.computer.id;
  try {
    await getLogger().withContext({ reason: "manual" }, () =>
      provisionComputer(deps, computerId, {
        ...ctx,
        screenLeaseId: screenLeaseIdForRun(lease, manualRunId),
      }),
    );
    scheduleComputerSleep(deps.jobs, bot.computer.id);
  } catch (error) {
    // The bot was deleted or moved to another computer while this boot waited.
    if (isRecordNotFound(error)) {
      throw new ClientError("NOT_FOUND", "Computer no longer exists");
    }
    throw error;
  } finally {
    await releaseComputerExecutionLease(deps.prisma, lease);
    await deps.events.publishSpaceChange?.(actor.spaceId, "computerUpdates");
  }
}
