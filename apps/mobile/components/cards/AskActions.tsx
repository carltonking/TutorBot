import { MenuView } from "@expo/ui/community/menu";
import { useLingui } from "@lingui/react/macro";
import { BOT_INSTRUCTIONS_MAX_LENGTH, QUIZ_EXPLAIN_FIRST_ACTION_ID } from "@rakazo/contracts";
import { plainMathText, quizVerdictFeedback, resolveAskChoice } from "@rakazo/core";
import { routineApprovalActionLabel } from "@rakazo/i18n/routine-approval";
import { typeScale } from "@rakazo/ui-tokens";
import { useState } from "react";
import type { ViewProps } from "react-native";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { errorText } from "../../lib/api/user-error";
import { mobileTokens } from "../../lib/appearance/appearance";
import type { AskAction } from "../../lib/cards/ask-action-label";
import { askActionLabel } from "../../lib/cards/ask-action-label";
import { native, useResolvedAppearance } from "../../lib/native/native";
import { NativeActionButton } from "../native/native-action-button";
import { NativeSymbol } from "../native/native-symbol";

const styles = StyleSheet.create({
  more: {
    alignItems: "center",
    justifyContent: "center",
    minWidth: 44,
    minHeight: 44,
  },
  option: {
    alignItems: "center",
    borderRadius: 12,
    flexDirection: "row",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  optionLabel: { ...typeScale.body, flex: 1 },
});

export function AskActions({
  actions,
  explainFirst,
  site,
  approval,
  instructions,
  routineUpdate,
  disabled,
  selectedAnswer,
  verdict,
  onAnswer,
  onDispute,
  accessibilityActions,
  onAccessibilityAction,
}: {
  actions: AskAction[];
  /** The quiz offers asking for an explanation before answering. */
  explainFirst?: boolean;
  site?: string;
  approval: boolean;
  instructions?: string;
  routineUpdate?: boolean;
  disabled?: boolean;
  selectedAnswer?: string;
  /** A tutor's quiz card's verdict on the pick, from the server. */
  verdict?: {
    correct: boolean;
    answer: string;
    explanation: string;
    corrected?: true;
    helped?: true;
  };
  onAnswer: (answer: string) => Promise<void>;
  /** Sends the learner's "I think I was right"; offered under a wrong verdict. */
  onDispute?: (text: string) => Promise<void>;
  accessibilityActions?: ViewProps["accessibilityActions"];
  onAccessibilityAction?: ViewProps["onAccessibilityAction"];
}) {
  const { t } = useLingui();
  const tokens = mobileTokens();
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [disputed, setDisputed] = useState(false);
  const feedback = verdict ? plainMathText(quizVerdictFeedback(verdict)) : "";
  const [draft, setDraft] = useState(instructions ?? "");
  const submitting = pendingAction !== null;
  const always = routineUpdate && actions.some((action) => action.id === "always");
  const displayActions =
    instructions !== undefined
      ? actions.flatMap((action) =>
          action.id === "allow"
            ? [action, { id: "edit", label: editing ? t`Cancel` : t`Edit` }]
            : [action],
        )
      : actions;

  const inlineActions = always
    ? displayActions.filter((action) => action.id !== "always")
    : displayActions;

  async function submit(answer: string) {
    if (disabled || submitting) return;
    setPendingAction(answer);
    try {
      await onAnswer(answer);
    } catch (error) {
      Alert.alert(t`Could not submit answer`, errorText(error, t`Please try again.`));
    } finally {
      setPendingAction(null);
    }
  }

  // A corrected verdict is the tutor's own second look, so there is nothing left to dispute.
  const canDispute = Boolean(onDispute) && verdict && !verdict.correct && !verdict.corrected;

  async function dispute() {
    if (!onDispute || submitting) return;
    setPendingAction("dispute");
    try {
      await onDispute(t`I think I was right`);
      setDisputed(true);
    } catch (error) {
      Alert.alert(t`Failed to send message`, errorText(error, t`Please try again.`));
    } finally {
      setPendingAction(null);
    }
  }

  return (
    <View style={{ marginTop: 12, gap: 6 }}>
      {editing ? (
        <TextInput
          accessibilityLabel={t`Instructions`}
          multiline
          maxLength={BOT_INSTRUCTIONS_MAX_LENGTH}
          value={draft}
          onChangeText={setDraft}
          style={{ color: tokens.foreground, backgroundColor: native.fill, padding: 12 }}
        />
      ) : null}
      <View
        style={{
          flexDirection: approval ? "row" : "column",
          // Option rows stack full width; a wrapping column sizes its line to the
          // widest row's own width, which collapses stretched rows.
          flexWrap: approval ? "wrap" : "nowrap",
          gap: approval ? 6 : 8,
        }}
      >
        {inlineActions.map((action) => {
          const emphasized = action.id === "allow" || action.id === "always";
          if (instructions !== undefined)
            return (
              <NativeActionButton
                key={action.id}
                accessibilityActions={accessibilityActions}
                onAccessibilityAction={onAccessibilityAction}
                label={
                  action.id === "edit"
                    ? action.label
                    : action.id === "allow"
                      ? t`Apply`
                      : t`Dismiss`
                }
                prominence={emphasized ? "primary" : "secondary"}
                fill={false}
                disabled={disabled || submitting}
                busy={pendingAction === action.id || (action.id === "allow" && submitting)}
                onPress={() =>
                  action.id === "edit"
                    ? setEditing((value) => !value)
                    : void submit(
                        editing && action.id === "allow"
                          ? JSON.stringify({ instructions: draft })
                          : action.id,
                      )
                }
              />
            );
          const label =
            (routineUpdate && routineApprovalActionLabel(action.id)) ||
            askActionLabel(action, { approval, site });
          if (approval)
            return (
              <NativeActionButton
                key={action.id}
                accessibilityActions={accessibilityActions}
                onAccessibilityAction={onAccessibilityAction}
                label={label}
                prominence={emphasized ? "primary" : "secondary"}
                fill={false}
                disabled={disabled || submitting}
                busy={pendingAction === action.id}
                onPress={() => void submit(action.id)}
              />
            );
          // A question's options read as a list of answers, not a stack of call-to-action pills.
          const chosen =
            selectedAnswer !== undefined &&
            resolveAskChoice(selectedAnswer, actions)?.id === action.id;
          const inactive = disabled || submitting;
          return (
            <Pressable
              key={action.id}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{
                disabled: inactive,
                // Options carry a selection state only once the question has an answer.
                ...(selectedAnswer === undefined ? {} : { selected: chosen }),
              }}
              accessibilityActions={accessibilityActions}
              onAccessibilityAction={onAccessibilityAction}
              disabled={inactive}
              onPress={() => void submit(action.id)}
              style={({ pressed }) => [
                styles.option,
                {
                  backgroundColor: pressed || chosen ? native.fillPressed : native.page,
                  opacity: inactive && !chosen && pendingAction !== action.id ? 0.6 : 1,
                },
              ]}
            >
              <Text
                style={[
                  styles.optionLabel,
                  { color: disabled && !chosen ? tokens.mutedForeground : tokens.foreground },
                ]}
              >
                {label}
              </Text>
              {pendingAction === action.id ? (
                <ActivityIndicator size="small" color={tokens.mutedForeground} />
              ) : chosen ? (
                <NativeSymbol
                  ios="checkmark"
                  android="checkmark"
                  size={15}
                  color={tokens.mutedForeground}
                />
              ) : null}
            </Pressable>
          );
        })}
        {always ? (
          <RoutineApprovalMenu
            disabled={disabled || submitting}
            busy={pendingAction === "always"}
            onApprove={() => void submit("always")}
          />
        ) : null}
      </View>
      {explainFirst && selectedAnswer === undefined ? (
        <NativeActionButton
          accessibilityActions={accessibilityActions}
          onAccessibilityAction={onAccessibilityAction}
          label={askActionLabel(
            { id: QUIZ_EXPLAIN_FIRST_ACTION_ID, label: "" },
            { approval: false },
          )}
          prominence="secondary"
          fill={false}
          disabled={disabled || submitting}
          busy={pendingAction === QUIZ_EXPLAIN_FIRST_ACTION_ID}
          onPress={() => void submit(QUIZ_EXPLAIN_FIRST_ACTION_ID)}
        />
      ) : null}
      {verdict ? (
        <View accessible style={{ marginTop: 4, gap: 4 }}>
          <Text
            style={{
              ...typeScale.body,
              color: verdict.correct ? tokens.success : tokens.destructive,
            }}
          >
            {verdict.corrected
              ? t`Corrected.`
              : verdict.helped
                ? t`Right, with help.`
                : verdict.correct
                  ? t`Correct.`
                  : verdict.answer
                    ? t`Not quite. The answer is ${plainMathText(verdict.answer)}.`
                    : t`Not quite.`}
          </Text>
          {feedback ? (
            <Text style={{ ...typeScale.body, color: tokens.foreground }}>{feedback}</Text>
          ) : null}
        </View>
      ) : null}
      {canDispute && !disputed ? (
        <NativeActionButton
          accessibilityActions={accessibilityActions}
          onAccessibilityAction={onAccessibilityAction}
          label={t`I think I was right`}
          prominence="secondary"
          fill={false}
          busy={pendingAction === "dispute"}
          disabled={submitting}
          onPress={() => void dispute()}
        />
      ) : null}
    </View>
  );
}

function RoutineApprovalMenu({
  disabled,
  busy,
  onApprove,
}: {
  disabled: boolean | undefined;
  busy: boolean;
  onApprove: () => void;
}) {
  const { t } = useLingui();
  const appearance = useResolvedAppearance();
  const tokens = mobileTokens();
  return (
    <MenuView
      actions={[
        {
          id: "always",
          title: routineApprovalActionLabel("always") ?? "",
          attributes: { disabled },
        },
      ]}
      colorScheme={appearance}
      onPressAction={onApprove}
    >
      <View
        accessible
        accessibilityRole="button"
        accessibilityState={{ disabled, busy }}
        accessibilityLabel={busy ? t`Sending…` : t`More approval options`}
        style={styles.more}
      >
        <NativeSymbol
          ios="ellipsis"
          android="ellipsis-horizontal"
          size={20}
          color={tokens.foreground}
        />
      </View>
    </MenuView>
  );
}
