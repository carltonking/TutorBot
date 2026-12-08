import {
  canRunLanguage,
  runCodeOnComputer,
  sandboxKindCapabilities,
  wakeableComputerRef,
} from "@rakazo/adapters";
import type { Actor, RunCodeInput, RunCodeResult } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { createRepos, parseComputerMode } from "@rakazo/db";
import type { RouterDeps } from "../router.js";
import { computerContext } from "../routes/shared.js";
import { bootBotComputer } from "./computer-boot.js";
import { clearGoneSandbox, keepComputerAwake } from "./computer-control.js";

export const RUN_CODE_FORBIDDEN = "Only the person this chat belongs to can run code here.";

/**
 * Runs a code editor card's code on the bot's computer for the person whose chat it is, starting
 * the computer when it is asleep. A result that is not `ran` says why nothing ran.
 */
export async function runCodeForChatOwner(
  deps: RouterDeps,
  actor: Actor,
  input: RunCodeInput,
): Promise<RunCodeResult> {
  const repos = createRepos(deps.prisma);
  // getBot only finds bots in the actor's own Space.
  const bot = await repos.getBot(actor, input.botId);
  // Other members of a shared Space can read this chat, but the computer runs code for its owner.
  if (bot.thread?.userId !== actor.userId) throw new ClientError("FORBIDDEN", RUN_CODE_FORBIDDEN);
  if (!canRunLanguage(input.language)) return { status: "not_runnable" };
  if (!bot.computer) return { status: "no_computer" };
  // A computer on the person's own machine runs commands through its own shell, not this script.
  if (sandboxKindCapabilities(bot.computer.kind).nativeShell) {
    return { status: "unsupported_computer" };
  }
  let computer: typeof bot.computer | null = bot.computer;
  if (computer.state !== "running" || !computer.providerRef) {
    await bootBotComputer(deps, actor, { ...bot, computer });
    computer = (await repos.getBot(actor, input.botId)).computer;
  }
  if (!computer?.providerRef || computer.state !== "running") return { status: "unavailable" };
  await keepComputerAwake(deps, computer.id);
  try {
    return await runCodeOnComputer(
      {
        sandbox: deps.sandbox,
        computer: await wakeableComputerRef(deps.prisma, computer),
        computerMode: parseComputerMode(computer.scope),
        botId: bot.id,
        context: computerContext(actor, bot.id, "code-run"),
      },
      input,
    );
  } catch (error) {
    // Only a sandbox that disappeared is answered here; clearGoneSandbox rethrows anything else.
    await clearGoneSandbox(deps, computer, error);
    return { status: "unavailable" };
  }
}
