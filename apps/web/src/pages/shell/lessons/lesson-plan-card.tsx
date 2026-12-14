import { useLingui } from "@lingui/react/macro";
import type { LessonPlan } from "@rakazo/contracts";
import { Button, cn, Popover, PopoverContent, PopoverTrigger } from "@rakazo/ui-web";
import { LessonStepIcon } from "./lesson-icons";

/**
 * A lesson's plan, pinned under the chat's header: the step under way and how many are done,
 * opening to the whole checklist. Nothing shows until the tutor has made a plan.
 */
export function LessonPlanCard({ plan }: { plan: LessonPlan }) {
  const { t } = useLingui();
  const { steps } = plan;
  if (!steps.length) return null;
  const done = steps.filter((step) => step.status === "done").length;
  const current =
    steps.find((step) => step.status === "doing") ?? steps.find((step) => step.status === "todo");
  const total = steps.length;
  const statusLabel = { done: t`Done:`, doing: t`Now:`, todo: t`To do:` };
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="floating"
            size="sm"
            data-testid="lesson-plan"
            aria-label={t`Lesson plan, ${done} of ${total} steps done`}
            className="app-no-drag min-w-0 max-w-full gap-2 px-3"
          />
        }
      >
        <LessonStepIcon status={current?.status ?? "done"} className="shrink-0" />
        <span dir="auto" className="min-w-0 truncate text-body-sm">
          {current?.text ?? t`Plan complete`}
        </span>
        <span className="shrink-0 text-label text-muted-foreground tabular-nums">
          {done}/{total}
        </span>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)]">
        <ol aria-label={t`Lesson plan`} className="flex flex-col gap-1.5">
          {steps.map((step, index) => (
            <li
              // Steps carry no ids, and the whole plan is replaced at once.
              key={index}
              data-step-status={step.status}
              className={cn(
                "flex items-start gap-2 text-body-sm",
                step.status === "done" && "text-muted-foreground",
                step.status === "doing" && "font-medium text-foreground",
              )}
            >
              <LessonStepIcon status={step.status} className="mt-0.5 shrink-0" />
              <span className="sr-only">{statusLabel[step.status]}</span>
              <span dir="auto" className="min-w-0">
                {step.text}
              </span>
            </li>
          ))}
        </ol>
      </PopoverContent>
    </Popover>
  );
}
