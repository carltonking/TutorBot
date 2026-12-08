import { Plural, Trans, useLingui } from "@lingui/react/macro";
import type { BotSource } from "@rakazo/contracts";
import { Button } from "@rakazo/ui-web";
import { ChevronDown, Folder, Trash2 } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

/** A folder's sources under one row: open it to see its files, or remove the whole folder. */
export function SourceFolderRow({
  folder,
  sources,
  linked,
  onRemove,
  children,
}: {
  folder: string;
  sources: readonly BotSource[];
  linked: boolean;
  onRemove: () => void;
  children: (source: BotSource) => ReactNode;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  return (
    <li>
      <div className="group flex items-start gap-2 py-1.5">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
          className="flex min-w-0 flex-1 items-start gap-2 rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Folder aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 text-body" dir="auto">
              <span className="truncate" title={folder}>
                {folder}
              </span>
              <ChevronDown
                aria-hidden="true"
                className={`size-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
              />
            </div>
            <div className="text-body-sm text-muted-foreground">
              <Plural value={sources.length} one="# file" other="# files" />
            </div>
            {linked ? (
              <div className="text-body-sm text-muted-foreground">
                <Trans>New files are added automatically</Trans>
              </div>
            ) : null}
          </div>
        </button>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t`Remove folder ${folder}`}
          title={t`Remove folder`}
          onClick={onRemove}
          className="shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 />
        </Button>
      </div>
      {open ? <ul className="ms-6 space-y-1">{sources.map(children)}</ul> : null}
    </li>
  );
}
