import { useLingui } from "@lingui/react/macro";
import type { MessageBlock } from "@rakazo/contracts";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { LessonIcon } from "./lesson-icons";
import { lessonPath } from "./lesson-route";

/** A lesson the tutor opened or finished, linked from its course chat. */
export function LessonLinkCard({
  block,
  botId,
}: {
  block: Extract<MessageBlock, { kind: "lesson" }>;
  botId: string;
}) {
  const { t } = useLingui();
  return (
    <Link
      to={lessonPath(botId, block.lessonId)}
      data-testid="lesson-link"
      aria-label={t`Open lesson ${block.title}`}
      className="flex w-full max-w-sm items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 text-body text-foreground transition-colors duration-150 hover:bg-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <LessonIcon size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
      <span dir="auto" className="min-w-0 flex-1 truncate font-medium">
        {block.title}
      </span>
      <ChevronRight
        size={16}
        aria-hidden="true"
        className="shrink-0 text-muted-foreground rtl:rotate-180"
      />
    </Link>
  );
}
