import { useLingui } from "@lingui/react/macro";
import { Button, cn } from "@rakazo/ui-web";
import { ArrowUp, Check } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";

const LETTER_CLASS =
  "grid size-7 shrink-0 place-items-center rounded-md border border-border bg-muted text-body-sm text-muted-foreground";

/** The letter box filled with the bot's color, for the option that is chosen or being typed. */
function filledLetter(accent: string): CSSProperties {
  return { backgroundColor: accent, borderColor: accent, color: "white" };
}

/**
 * A lettered answer row for question cards; it only fills on hover or once chosen. With `accent`
 * (the bot's color) a chosen row fills its letter box with that color instead of a check mark.
 */
export function OptionRow({
  letter,
  selected,
  disabled,
  accent,
  onClick,
  children,
}: {
  letter: string;
  selected?: boolean;
  disabled?: boolean;
  accent?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const colored = selected && accent !== undefined;
  return (
    <Button
      variant="ghost"
      disabled={disabled}
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "-mx-2 h-auto w-[calc(100%+1rem)] min-w-0 justify-start gap-3 whitespace-normal px-2 py-2 text-start text-body-lg font-normal",
        selected && "disabled:opacity-100",
        selected && !colored && "bg-accent",
        colored && "text-foreground disabled:bg-transparent",
      )}
    >
      <span
        aria-hidden
        className={LETTER_CLASS}
        style={colored ? filledLetter(accent) : undefined}
      >
        {letter}
      </span>
      <span className="flex-1">{children}</span>
      {selected && !colored ? <Check aria-hidden className="text-muted-foreground" /> : null}
    </Button>
  );
}

/**
 * The last row of a question card: the person's own answer instead of one of the options. It
 * reads "Something else" until they type in it. While they type, its letter takes the bot's
 * color and a send button shows; Enter or the button sends what they typed.
 */
export function OtherOptionRow({
  letter,
  disabled,
  accent,
  onSubmit,
}: {
  letter: string;
  disabled?: boolean;
  accent?: string;
  onSubmit: (text: string) => void;
}) {
  const { t } = useLingui();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const typing = text.trim().length > 0;
  const active = typing || focused;
  return (
    <form
      className={cn(
        "-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-md px-2 py-2 text-body-lg hover:bg-accent",
        active && "bg-accent",
      )}
      onSubmit={(event) => {
        event.preventDefault();
        if (typing) onSubmit(text);
      }}
    >
      <span
        aria-hidden
        className={cn(LETTER_CLASS, active && !accent && "border-primary bg-primary text-primary-foreground")}
        style={active && accent ? filledLetter(accent) : undefined}
      >
        {letter}
      </span>
      <input
        aria-label={t`Something else`}
        placeholder={t`Something else`}
        value={text}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
      />
      {typing ? (
        <Button
          type="submit"
          size="icon-sm"
          aria-label={t`Send answer`}
          disabled={disabled}
          className="shrink-0 rounded-full"
          style={accent ? { backgroundColor: accent, color: "white" } : undefined}
        >
          <ArrowUp aria-hidden className="size-4" />
        </Button>
      ) : null}
    </form>
  );
}
