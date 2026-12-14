import { ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { LessonPlan, LessonStep } from "@rakazo/contracts";
import { typeScale } from "@rakazo/ui-tokens";
import { StyleSheet, Text, View } from "react-native";
import { lessonStepSymbol } from "../../lib/lessons/lesson-display";
import { useMobileTokens } from "../../lib/native/native";
import { NativeSymbol } from "../native/native-symbol";

/** A lesson's plan above its first message: each step with its status, finished ones quiet. */
export function LessonPlanCard({ plan }: { plan: LessonPlan | undefined }) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  if (!plan?.steps.length) return null;
  const statusLabel = (status: LessonStep["status"]) =>
    status === "done" ? t`Done` : status === "doing" ? t`In progress` : t`To do`;
  return (
    <View
      testID="lesson-plan"
      accessibilityLabel={t`Lesson plan`}
      style={[styles.card, { backgroundColor: tokens.card, borderColor: `${tokens.foreground}1F` }]}
    >
      {plan.steps.map((step, index) => {
        const symbol = lessonStepSymbol(step.status);
        const color = step.status === "done" ? tokens.mutedForeground : tokens.foreground;
        return (
          <View
            // Steps have no id; the plan is replaced whole when it changes.
            key={`${index}:${step.text}`}
            accessible
            accessibilityLabel={t`${ph({ status: statusLabel(step.status) })}: ${ph({ step: step.text })}`}
            style={styles.step}
          >
            <View style={styles.symbol}>
              <NativeSymbol ios={symbol.ios} android={symbol.android} size={16} color={color} />
            </View>
            <Text style={[styles.text, { color }]}>{step.text}</Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 8,
    marginBottom: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    borderWidth: 1,
  },
  step: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  // Centres the symbol on the first line of its step.
  symbol: { marginTop: 1.5 },
  text: { ...typeScale.secondary, flex: 1, minWidth: 0 },
});
