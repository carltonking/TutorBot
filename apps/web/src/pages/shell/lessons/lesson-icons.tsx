import { useLingui } from "@lingui/react/macro";
import type { LessonState, LessonStep } from "@rakazo/contracts";
import type { IconRole } from "@rakazo/ui-tokens/icons";
import { lessonStateIcon, lessonStepIcon } from "@rakazo/ui-tokens/icons";
import type { LucideIcon } from "lucide-react";
import { BookOpen, CircleCheckBig, CircleDashed, LoaderCircle, MessageCircle } from "lucide-react";

/** The lucide icon each lesson role names in `iconRoles`. */
const roleIcons = {
  lesson: BookOpen,
  todo: CircleDashed,
  inProgress: LoaderCircle,
  yourTurn: MessageCircle,
  done: CircleCheckBig,
} as const satisfies Partial<Record<IconRole, LucideIcon>>;

export const LessonIcon = roleIcons.lesson;

/** The icon beside a lesson's title, which says whose turn it is or that it is done. */
export function LessonStateIcon({ state, className }: { state: LessonState; className?: string }) {
  const Icon = roleIcons[lessonStateIcon[state]];
  return <Icon size={14} strokeWidth={1.75} aria-hidden="true" className={className} />;
}

export function LessonStepIcon({
  status,
  className,
}: {
  status: LessonStep["status"];
  className?: string;
}) {
  const Icon = roleIcons[lessonStepIcon[status]];
  return <Icon size={14} strokeWidth={1.75} aria-hidden="true" className={className} />;
}

/** What a lesson's state icon means, for screen readers and tooltips. */
export function useLessonStateLabel() {
  const { t } = useLingui();
  return (state: LessonState) =>
    state === "working" ? t`Tutor is working` : state === "done" ? t`Finished` : t`Your turn`;
}
