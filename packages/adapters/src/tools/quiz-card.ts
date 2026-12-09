import { QUIZ_EXPLAIN_FIRST_ACTION_ID } from "@rakazo/contracts";
import { QUIZ_EXPLAIN_FIRST_LABEL } from "@rakazo/core";
import { QUIZ_TOOL } from "./builtin-teaching.tool-definition.js";

/**
 * The options a question card shows. A tutor's quiz always also offers asking for the question
 * to be explained first. Only the options go on the card: a quiz's answer key stays on its call.
 */
export function askCardActions(
  toolName: string,
  options: readonly string[],
): { actions?: Array<{ id: string; label: string }> } {
  const actions = options.map((label, index) => ({ id: `choice-${index + 1}`, label }));
  if (toolName === QUIZ_TOOL) {
    actions.push({ id: QUIZ_EXPLAIN_FIRST_ACTION_ID, label: QUIZ_EXPLAIN_FIRST_LABEL });
  }
  return actions.length > 0 ? { actions } : {};
}
