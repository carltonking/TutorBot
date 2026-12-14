import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot, LessonDetail } from "@rakazo/contracts";
import {
  LESSON_TITLE_MAX_LENGTH,
  LESSON_TITLE_MIN_LENGTH,
  MAX_OPEN_LESSONS,
} from "@rakazo/contracts";
import {
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldGroup,
  FieldLabel,
  Input,
} from "@rakazo/ui-web";
import { useId, useState } from "react";
import { Notice } from "../../../components/Notice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorCode, errorText } from "../../../lib/query/user-error";

/** Asks for a lesson's title and opens it with the tutor; an open one with that title reopens. */
export function NewLessonDialog({
  bot,
  onCancel,
  onOpened,
}: {
  bot: Pick<Bot, "id" | "name">;
  onCancel: () => void;
  onOpened: (lesson: LessonDetail) => void;
}) {
  const { t } = useLingui();
  const titleId = useId();
  const queries = useSpaceQueries();
  const [title, setTitle] = useState("");
  const create = useSave({
    save: (input: string, rpc) => rpc.lessons.create({ botId: bot.id, title: input }),
    stale: [queries.lessons.key()],
    onSaved: onOpened,
    closesScreen: true,
  });
  const trimmed = title.trim();
  const error = create.error
    ? errorCode(create.error) === "lesson_limit"
      ? t`${bot.name} already has ${MAX_OPEN_LESSONS} open lessons. Finish one to start another.`
      : errorText(create.error, t`Could not start the lesson`)
    : null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !create.pending) onCancel();
      }}
    >
      <DialogContent showCloseButton={false} aria-describedby={undefined}>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed.length >= LESSON_TITLE_MIN_LENGTH) create.run(trimmed);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <Trans>New lesson</Trans>
            </DialogTitle>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={titleId}>
                <Trans>Title</Trans>
              </FieldLabel>
              <Input
                id={titleId}
                autoFocus
                maxLength={LESSON_TITLE_MAX_LENGTH}
                value={title}
                placeholder={t`Chapter 3 review`}
                onChange={(event) => setTitle(event.target.value)}
              />
            </Field>
          </FieldGroup>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={create.pending} onClick={onCancel}>
              <Trans>Cancel</Trans>
            </Button>
            <Button
              type="submit"
              disabled={create.pending || trimmed.length < LESSON_TITLE_MIN_LENGTH}
            >
              <Trans>Start</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
