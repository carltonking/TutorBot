import type { LessonState, LessonStep } from "@rakazo/contracts";
import { iconRoles, lessonStateIcon, lessonStepIcon } from "@rakazo/ui-tokens/icons";
import type Ionicons from "@react-native-vector-icons/ionicons";
import type { SFSymbol } from "expo-symbols";
import type { ComponentProps } from "react";

type LessonIconRole =
  | (typeof lessonStateIcon)[LessonState]
  | (typeof lessonStepIcon)[LessonStep["status"]];

// The shared roles name SF Symbols only; Android draws the closest Ionicons glyph.
const androidIcons = {
  inProgress: "time-outline",
  yourTurn: "chatbubble-outline",
  done: "checkmark-circle-outline",
  todo: "ellipse-outline",
} as const satisfies Record<LessonIconRole, ComponentProps<typeof Ionicons>["name"]>;

export type LessonSymbol = { ios: SFSymbol; android: ComponentProps<typeof Ionicons>["name"] };

function lessonSymbol(role: LessonIconRole): LessonSymbol {
  return { ios: iconRoles[role].sf, android: androidIcons[role] };
}

export function lessonStateSymbol(state: LessonState): LessonSymbol {
  return lessonSymbol(lessonStateIcon[state]);
}

export function lessonStepSymbol(status: LessonStep["status"]): LessonSymbol {
  return lessonSymbol(lessonStepIcon[status]);
}

/** Opens one of a tutor's lessons in the chat screen; the title shows until the lesson loads. */
export function lessonRoute(botId: string, lesson: { id: string; title: string }) {
  return {
    pathname: "/thread" as const,
    params: { botId, lessonId: lesson.id, lessonTitle: lesson.title },
  };
}
