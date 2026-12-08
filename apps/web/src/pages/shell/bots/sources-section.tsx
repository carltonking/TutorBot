import { Plural, Trans, useLingui } from "@lingui/react/macro";
import type { BotSource } from "@rakazo/contracts";
import { SOURCE_MAX_BYTES, SOURCE_READABLE_EXTENSIONS } from "@rakazo/contracts";
import { formatFileSize } from "@rakazo/core";
import { writeSaved } from "@rakazo/core/query";
import { Button, Spinner } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, FileText, FolderPlus, Plus, Trash2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { ConfirmDialog } from "../../../components/ConfirmDialog";
import { Notice } from "../../../components/Notice";
import { readFileAsBase64 } from "../../../lib/composer/pending-attachments";
import { desktopBridge } from "../../../lib/platform/desktop";
import { useQueryUserId, useSave, useSpaceQueries } from "../../../lib/query/query";
import { selectedSpaceId } from "../../../lib/query/rpc";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { PanelSection } from "./bot-settings-sections";
import { groupSources, sourceFolderName } from "./source-folder-plan";
import { SourceFolderRow } from "./source-folder-row";
import {
  LINKED_FOLDERS_KEY,
  syncSourceFolder,
  unlinkSourceFolder,
  useLinkedFolders,
} from "./source-folder-sync";
import type { PickedSource } from "./source-folders";
import { isReadableSourceFile, pickedFromDrop, pickedFromList } from "./source-folders";

const NO_SOURCES: BotSource[] = [];
const ACCEPT = SOURCE_READABLE_EXTENSIONS.map((extension) => `.${extension}`).join(",");

type Problem = { name: string; message: string };

const SKIPPED_SHOWN = 10;
const OPEN_KEY = "tutorbot:sources-open";

function storedOpen(): boolean {
  try {
    return window.localStorage.getItem(OPEN_KEY) !== "false";
  } catch {
    return true;
  }
}

function extensionOf(name: string): string {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

function SourceStatus({ source }: { source: BotSource }) {
  if (source.status === "parsing") {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Spinner className="size-3" />
        <Trans>Reading…</Trans>
      </span>
    );
  }
  if (source.status === "failed") {
    return <span className="text-destructive">{source.error ?? <Trans>Failed</Trans>}</span>;
  }
  const count = source.pageCount;
  return (
    <>
      {count === null ? (
        <Trans>Ready</Trans>
      ) : source.kind === "pptx" ? (
        <Plural value={count} one="# slide" other="# slides" />
      ) : (
        <Plural value={count} one="# page" other="# pages" />
      )}
      {source.needsOcrPages > 0 ? (
        <div>
          <Plural
            value={source.needsOcrPages}
            one="Needs OCR on # page"
            other="Needs OCR on # pages"
          />
        </div>
      ) : null}
    </>
  );
}

/** The course files a bot teaches from: add, see whether each could be read, remove. */
export function SourcesSection({ botId }: { botId: string }) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const queryClient = useQueryClient();
  const list = queries.sources.list.queryOptions({ input: { botId } });
  // The server signals when a file finishes reading, so the list is re-read then.
  const sources = [...(useQuery(list).data ?? NO_SOURCES)].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const bodyId = useId();
  // Folding is remembered across bots and visits, so a long file list stays out of the way.
  const [open, setOpen] = useState(storedOpen);
  function toggle() {
    setOpen((was) => {
      try {
        window.localStorage.setItem(OPEN_KEY, String(!was));
      } catch {
        // Private browsing can refuse storage; the fold still works for this visit.
      }
      return !was;
    });
  }
  const [skipped, setSkipped] = useState<PickedSource[]>([]);
  const [uploading, setUploading] = useState<string[]>([]);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [removing, setRemoving] = useState<BotSource | null>(null);
  const [removingFolder, setRemovingFolder] = useState<string | null>(null);
  const linked = useLinkedFolders(botId);
  const { groups, loose } = groupSources(
    sources,
    linked.map((folder) => folder.name),
  );

  const upload = useSave({
    stale: [list.queryKey],
    save: async (picked: PickedSource[], rpc) => {
      setProblems([]);
      setUploading(picked.map((entry) => entry.name));
      const failed: Problem[] = [];
      for (const { file, name } of picked) {
        try {
          if (!(SOURCE_READABLE_EXTENSIONS as readonly string[]).includes(extensionOf(file.name))) {
            throw new Error(t`This file type is not supported.`);
          }
          if (file.size > SOURCE_MAX_BYTES) {
            throw new Error(t`Too large. The limit is ${formatFileSize(SOURCE_MAX_BYTES)}.`);
          }
          const created = await rpc.sources.upload({
            botId,
            name,
            mimeType: file.type || "application/octet-stream",
            contentBase64: await readFileAsBase64(file),
          });
          await writeSaved(queryClient, list.queryKey, (current) => [
            created,
            ...(current ?? []).filter((source) => source.id !== created.id),
          ]);
        } catch (error) {
          failed.push({
            name,
            message: error instanceof Error ? error.message : t`Could not upload`,
          });
        }
        setUploading((names) => names.filter((entry) => entry !== name));
      }
      setProblems(failed);
    },
  });

  const remove = useSave({
    stale: [list.queryKey],
    save: async (source: BotSource, rpc) => {
      await rpc.sources.remove({ botId, sourceId: source.id });
      await writeSaved(queryClient, list.queryKey, (current) =>
        (current ?? []).filter((entry) => entry.id !== source.id),
      );
    },
    onSaved: () => setRemoving(null),
  });

  /** Stops following the folder first, so a sync can't add its files back while they go. */
  const removeFolder = useSave({
    stale: [list.queryKey],
    save: async (folder: string, rpc) => {
      for (const entry of linked.filter((candidate) => candidate.name === folder)) {
        await unlinkSourceFolder(entry.id);
      }
      await queryClient.invalidateQueries({ queryKey: LINKED_FOLDERS_KEY });
      // Read the list again rather than use the one on screen: a file the sync was uploading
      // when the folder was removed is only in the fresh list, and would otherwise stay behind.
      const group = (await rpc.sources.list({ botId })).filter(
        (source) => sourceFolderName(source.name) === folder,
      );
      for (const source of group) {
        await rpc.sources.remove({ botId, sourceId: source.id });
        await writeSaved(queryClient, list.queryKey, (current) =>
          (current ?? []).filter((entry) => entry.id !== source.id),
        );
      }
    },
    onSaved: () => setRemovingFolder(null),
  });

  /** Files picked one by one are all tried; from a folder, files that can't be read are skipped. */
  function add(picked: PickedSource[], fromFolder: boolean) {
    const readable = fromFolder
      ? picked.filter((entry) => isReadableSourceFile(entry.file.name))
      : picked;
    setSkipped(picked.filter((entry) => !readable.includes(entry)));
    // Adding a folder again sends only the files the bot doesn't have yet.
    const fresh = fromFolder
      ? readable.filter(
          (entry) =>
            !sources.some(
              (source) => source.name === entry.name && source.size === entry.file.size,
            ),
        )
      : readable;
    if (fresh.length) upload.run(fresh);
  }

  const userId = useQueryUserId();
  const boundSpaceId = useBoundSpaceId();
  /**
   * The desktop app links the folder, so files added to it later reach the bot too; a browser
   * can only copy the files it holds now.
   */
  function addFolder() {
    const folders = desktopBridge()?.sourceFolders;
    const spaceId = boundSpaceId === undefined ? selectedSpaceId() : boundSpaceId;
    if (!folders || !spaceId) {
      folderInput.current?.click();
      return;
    }
    void folders.link(botId, spaceId).then((folder) => {
      if (!folder) return;
      void queryClient.invalidateQueries({ queryKey: LINKED_FOLDERS_KEY });
      void syncSourceFolder(folder, { userId, queryClient });
    });
  }

  const empty = !sources.length && !uploading.length && !linked.length;

  function sourceRow(source: BotSource, label = source.name) {
    return (
      <li key={source.id} className="group flex items-start gap-2 py-1.5">
        <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-body" dir="auto" title={source.name}>
            {label}
          </div>
          <div className="text-body-sm text-muted-foreground">
            <SourceStatus source={source} />
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t`Remove ${source.name}`}
          title={t`Remove`}
          onClick={() => setRemoving(source)}
          className="shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        >
          <Trash2 />
        </Button>
      </li>
    );
  }
  const addFiles = (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t`Add files`}
        title={t`Add files`}
        disabled={upload.pending}
        onClick={() => fileInput.current?.click()}
      >
        <Plus className="size-4" />
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t`Add folder`}
        title={t`Add folder`}
        disabled={upload.pending}
        onClick={addFolder}
      >
        <FolderPlus className="size-4" />
      </Button>
    </div>
  );

  return (
    <PanelSection
      label={
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={toggle}
          className="-my-2 flex min-h-10 items-center gap-1 rounded-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Trans>Sources</Trans>
          {!open && sources.length ? (
            <span className="tabular-nums text-muted-foreground">({sources.length})</span>
          ) : null}
          <ChevronDown
            aria-hidden="true"
            className={`size-3.5 transition-transform ${open ? "rotate-180" : ""}`}
          />
        </button>
      }
      action={open && !empty ? addFiles : null}
    >
      <div id={bodyId} hidden={!open}>
        {/* biome-ignore lint/a11y/useSemanticElements: a drop target, not form fields; Add files is the keyboard route. */}
        <div
          role="group"
          aria-label={t`Sources`}
          data-testid="bot-sources"
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const transfer = event.dataTransfer;
            const hasFolder = [...transfer.items].some(
              (item) => item.webkitGetAsEntry()?.isDirectory,
            );
            void pickedFromDrop(transfer).then((picked) => add(picked, hasFolder));
          }}
          className={`rounded-xl bg-muted/50 p-4 ${dragging ? "ring-2 ring-ring" : ""}`}
        >
          <input
            ref={fileInput}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            data-testid="bot-sources-input"
            onChange={(event) => {
              add(pickedFromList(event.target.files ?? []), false);
              // The same file can be picked again after a failure.
              event.target.value = "";
            }}
          />
          <input
            ref={folderInput}
            type="file"
            multiple
            hidden
            data-testid="bot-sources-folder-input"
            {...{ webkitdirectory: "" }}
            onChange={(event) => {
              add(pickedFromList(event.target.files ?? []), true);
              event.target.value = "";
            }}
          />
          {empty ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="min-w-48 flex-1 text-body text-muted-foreground">
                <Trans>This bot teaches from files added here.</Trans>
              </span>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  disabled={upload.pending}
                  onClick={() => fileInput.current?.click()}
                >
                  <Plus />
                  <Trans>Add files</Trans>
                </Button>
                <Button variant="secondary" disabled={upload.pending} onClick={addFolder}>
                  <FolderPlus />
                  <Trans>Add folder</Trans>
                </Button>
              </div>
            </div>
          ) : (
            <ul className="space-y-1">
              {uploading.map((name) => (
                <li key={`uploading:${name}`} className="flex items-start gap-2 py-1.5">
                  <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-body" dir="auto">
                      {name}
                    </div>
                    <div className="inline-flex items-center gap-1.5 text-body-sm text-muted-foreground">
                      <Spinner className="size-3" />
                      <Trans>Uploading</Trans>
                    </div>
                  </div>
                </li>
              ))}
              {groups.map(({ folder, sources: inFolder }) => (
                <SourceFolderRow
                  key={`folder:${folder}`}
                  folder={folder}
                  sources={inFolder}
                  linked={linked.some((entry) => entry.name === folder)}
                  onRemove={() => setRemovingFolder(folder)}
                >
                  {(source) => sourceRow(source, source.name.slice(folder.length + 3))}
                </SourceFolderRow>
              ))}
              {loose.map((source) => sourceRow(source))}
            </ul>
          )}
        </div>
        {skipped.length ? (
          <div
            data-testid="bot-sources-skipped"
            className="mt-2 text-body-sm text-muted-foreground"
          >
            <Plural
              value={skipped.length}
              one="Skipped # file that can't be read:"
              other="Skipped # files that can't be read:"
            />
            <ul className="mt-1 space-y-0.5">
              {skipped.slice(0, SKIPPED_SHOWN).map(({ name, file }) => (
                <li key={name} className="break-words" dir="auto">
                  {name}:{" "}
                  {file.name.startsWith(".") ? (
                    <Trans>hidden system file</Trans>
                  ) : extensionOf(file.name) && file.name.includes(".") ? (
                    <Trans>.{extensionOf(file.name)} files aren't supported</Trans>
                  ) : (
                    <Trans>no file type</Trans>
                  )}
                </li>
              ))}
            </ul>
            {skipped.length > SKIPPED_SHOWN ? (
              <div className="mt-0.5">
                <Plural
                  value={skipped.length - SKIPPED_SHOWN}
                  one="and # more"
                  other="and # more"
                />
              </div>
            ) : null}
            <div className="mt-1">
              <Trans>Supported: PDF, PowerPoint, Word, HTML, text, Markdown and CSV.</Trans>
            </div>
          </div>
        ) : null}
        {problems.length ? (
          <Notice tone="error" className="mt-2">
            <div>
              {problems.map((problem) => (
                <div key={problem.name} className="break-words">
                  {problem.name}: {problem.message}
                </div>
              ))}
            </div>
          </Notice>
        ) : null}
        {removing ? (
          <ConfirmDialog
            onCancel={() => setRemoving(null)}
            title={<Trans>Remove {removing.name}?</Trans>}
            confirmLabel={<Trans>Remove</Trans>}
            busy={remove.pending}
            error={remove.error ? t`Could not remove` : null}
            onConfirm={() => remove.run(removing)}
          />
        ) : null}
        {removingFolder !== null ? (
          <ConfirmDialog
            onCancel={() => setRemovingFolder(null)}
            title={<Trans>Remove folder {removingFolder}?</Trans>}
            description={
              <Trans>
                Its files are removed from this bot, and files added to the folder later aren't
                added.
              </Trans>
            }
            confirmLabel={<Trans>Remove</Trans>}
            busy={removeFolder.pending}
            error={removeFolder.error ? t`Could not remove` : null}
            onConfirm={() => removeFolder.run(removingFolder)}
          />
        ) : null}
      </div>
    </PanelSection>
  );
}
