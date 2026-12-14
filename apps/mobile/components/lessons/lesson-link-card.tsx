import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { iconRoles } from "@rakazo/ui-tokens/icons";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text } from "react-native";
import { lessonRoute } from "../../lib/lessons/lesson-display";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

type LessonBlock = Extract<MessageBlock, { kind: "lesson" }>;

/** A lesson the tutor opened, posted in its course chat: tapping it opens the lesson. */
export function LessonLinkCard({ block, botId }: { block: LessonBlock; botId: string }) {
  const { t } = useLingui();
  const router = useRouter();
  const tokens = useMobileTokens();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t`Open ${ph({ title: block.title })}`}
      testID="lesson-link"
      onPress={() => router.push(lessonRoute(botId, { id: block.lessonId, title: block.title }))}
      style={({ pressed }) => [
        styles.card,
        {
          backgroundColor: tokens.card,
          borderColor: `${tokens.foreground}1F`,
          opacity: pressed ? 0.85 : 1,
        },
      ]}
    >
      <NativeSymbol
        ios={iconRoles.lesson.sf}
        android="book-outline"
        size={20}
        color={tokens.foreground}
      />
      <Text numberOfLines={2} style={[styles.title, { color: tokens.foreground }]}>
        {block.title}
      </Text>
      <NativeSymbol
        ios={iconRoles.forward.sf}
        android="chevron-forward"
        size={14}
        color={tokens.mutedForeground}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  title: { ...typeScale.body, flex: 1, minWidth: 0 },
});
