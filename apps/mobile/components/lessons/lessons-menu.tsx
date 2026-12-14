import { MenuView } from "@expo/ui/community/menu";
import { t } from "@lingui/core/macro";
import type { LessonSummary } from "@rakazo/contracts";
import { iconRoles } from "@rakazo/ui-tokens/icons";
import type { NativeStackNavigationOptions } from "expo-router";
import { View } from "react-native";
import { lessonStateSymbol } from "../../lib/lessons/lesson-display";
import { useResolvedAppearance } from "../../lib/native/native";
import { iosAtLeast } from "../../lib/native/native-controls";
import { NativeSymbol } from "../native/native-symbol";

type LessonsMenuProps = {
  lessons: readonly Pick<LessonSummary, "id" | "title" | "state">[];
  onOpen: (lesson: Pick<LessonSummary, "id" | "title">) => void;
  color: string;
};

/**
 * A course tutor's chat header: its open lessons, each with its state, in a native menu that
 * opens the one picked. A native bar menu on iOS 26, the same menu behind a button elsewhere.
 */
export function lessonsHeaderOptions(props: LessonsMenuProps): NativeStackNavigationOptions {
  const label = t`Lessons`;
  if (iosAtLeast(26))
    return {
      unstable_headerRightItems: () => [
        {
          type: "menu" as const,
          label,
          accessibilityLabel: label,
          icon: { type: "sfSymbol" as const, name: iconRoles.lesson.sf },
          menu: {
            items: props.lessons.map((lesson) => ({
              type: "action" as const,
              label: lesson.title,
              icon: { type: "sfSymbol" as const, name: lessonStateSymbol(lesson.state).ios },
              onPress: () => props.onOpen(lesson),
            })),
          },
        },
      ],
    };
  return {
    unstable_headerRightItems: undefined,
    headerRight: () => <LessonsMenu {...props} label={label} />,
  };
}

function LessonsMenu({ lessons, onOpen, color, label }: LessonsMenuProps & { label: string }) {
  const colorScheme = useResolvedAppearance();
  return (
    <MenuView
      actions={lessons.map((lesson) => ({
        id: lesson.id,
        title: lesson.title,
        image: lessonStateSymbol(lesson.state).ios,
      }))}
      colorScheme={colorScheme}
      onPressAction={({ nativeEvent }) => {
        const lesson = lessons.find((candidate) => candidate.id === nativeEvent.event);
        if (lesson) onOpen(lesson);
      }}
    >
      {/* A sized trigger: an unsized one can collapse to zero width on some Android builds. */}
      <View
        accessible
        accessibilityRole="button"
        accessibilityLabel={label}
        style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}
      >
        <NativeSymbol ios={iconRoles.lesson.sf} android="book-outline" size={21} color={color} />
      </View>
    </MenuView>
  );
}
