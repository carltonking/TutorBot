import { useLingui } from "@lingui/react/macro";
import type { Bot, Group, ThreadSnapshot } from "@rakazo/contracts";
import { MEETING_CALENDAR_RETURN_PARAM } from "@rakazo/contracts";
import { BotAvatar, Button, cn, GroupAvatar } from "@rakazo/ui-web";
import { Gift, Menu, Phone, Video } from "lucide-react";
import type { ReactNode } from "react";
import { lazy, Suspense, useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useBilling } from "../../../components/billing/SubscriptionGate";
import { IconTooltip } from "../../../components/IconTooltip";
import { InviteDialog } from "../../../components/spaces/InviteDialog";
import { WindowChrome } from "../../../components/WindowChrome";
import { desktopBridge, windowChromeKind } from "../../../lib/platform/desktop";

const MeetingsDialog = lazy(() => import("../meetings/meetings-dialog"));

/** The floating header over the transcript: navigation, the chat's name, call and invite. */
export function ChatHeader({
  counselor,
  onOpenCounselor,
  inGroup,
  active,
  activeGroup,
  activeSnapshot,
  phoneCallsEnabled,
  meetingsEnabled,
  voiceReady,
  inCall,
  panelOpen,
  onOpenNavigation,
  onTogglePanel,
  onCall,
  lessonTitle,
  lessonActions,
  lessonPlan,
}: {
  counselor?: Bot;
  onOpenCounselor?: (id: string) => void;
  inGroup: boolean;
  active: Bot | undefined;
  activeGroup: Group | undefined;
  activeSnapshot: ThreadSnapshot | null;
  phoneCallsEnabled: boolean;
  meetingsEnabled?: boolean;
  /** False while the voice status loads or no voice is connected; the button then opens voice settings. */
  voiceReady: boolean;
  inCall: boolean;
  panelOpen: boolean;
  onOpenNavigation: () => void;
  onTogglePanel: () => void;
  onCall: (bot: Bot) => void;
  /** Set in one of the bot's lessons, whose title then names the chat. */
  lessonTitle?: string;
  /** New lesson in a course tutor's chat, or Finish and Reopen in one of its lessons. */
  lessonActions?: ReactNode;
  /** The open lesson's plan, under the chat's name. */
  lessonPlan?: ReactNode;
}) {
  const { t } = useLingui();
  const referral = useBilling().status?.referral;
  const [inviteOpen, setInviteOpen] = useState(false);
  const macChrome = windowChromeKind(desktopBridge()) === "darwin";
  const counselorActive = counselor !== undefined && !inGroup && active?.id === counselor.id;
  const chatName = inGroup
    ? (activeGroup?.name ?? activeSnapshot?.groupName ?? t`Group`)
    : (lessonTitle ?? active?.name);
  const settingsButton =
    inGroup || active ? (
      <Button
        variant="floating"
        data-testid="bot-settings-trigger"
        aria-label={chatName}
        aria-expanded={panelOpen}
        onClick={onTogglePanel}
        className={cn(
          "app-no-drag min-w-0 max-w-full gap-2 ps-1",
          counselor ? "pe-1 sm:pe-3.5" : "pe-3.5",
        )}
      >
        {inGroup ? (
          <GroupAvatar members={activeSnapshot?.members ?? activeGroup?.members ?? []} size={26} />
        ) : active ? (
          <BotAvatar
            avatarSet={active.avatarSet}
            color={active.color}
            identity={active.id}
            size={26}
            status={active.status}
          />
        ) : null}
        <span
          className={cn(
            "min-w-0 truncate text-body-lg font-medium text-foreground",
            counselor ? "hidden sm:block" : "block",
          )}
          dir="auto"
        >
          {chatName}
        </span>
      </Button>
    ) : (
      <div />
    );
  return (
    <div
      data-testid="chat-header"
      className="pointer-events-none absolute inset-x-0 top-0 z-10 grid grid-cols-[minmax(0,1fr)_minmax(0,auto)_minmax(0,1fr)] items-center gap-2 px-3 pt-2 pb-3 md:px-[22px] [&_button]:pointer-events-auto"
    >
      <div className="flex min-w-0 items-center gap-1">
        {macChrome ? <WindowChrome className="md:hidden" /> : null}
        <Button
          variant="floating"
          size="icon-lg"
          data-navigation-trigger=""
          aria-label={t`Open navigation`}
          onClick={onOpenNavigation}
          className="app-no-drag md:hidden"
        >
          <Menu strokeWidth={1.75} className="size-4.5" />
        </Button>
        {counselor && !counselorActive && (active || inGroup) ? settingsButton : null}
      </div>
      {counselor ? (
        <Button
          variant="floating"
          data-testid={counselorActive ? "bot-settings-trigger" : undefined}
          data-college-counselor=""
          aria-label={counselor.name}
          aria-expanded={counselorActive ? panelOpen : undefined}
          onClick={() => {
            if (counselorActive) onTogglePanel();
            else onOpenCounselor?.(counselor.id);
          }}
          className="app-no-drag min-w-0 gap-2"
        >
          <BotAvatar
            avatarSet={counselor.avatarSet}
            color={counselor.color}
            identity={counselor.id}
            size={26}
            status={counselor.status}
          />
          <span className="max-w-28 truncate sm:max-w-48" dir="auto">
            {counselor.name}
          </span>
        </Button>
      ) : (
        settingsButton
      )}
      <div className="flex items-center justify-self-end gap-2">
        {lessonActions}
        {phoneCallsEnabled && !inGroup && active ? (
          <IconTooltip label={inCall ? t`Open call` : t`Call`}>
            <Button
              variant="floating"
              size="icon-lg"
              data-testid="call-button"
              aria-label={inCall ? t`Open call` : t`Call`}
              onClick={() => onCall(active)}
              data-active={inCall ? "" : undefined}
              data-voice-ready={voiceReady ? "" : undefined}
              className="app-no-drag"
            >
              <Phone strokeWidth={1.75} className="size-4.5" />
            </Button>
          </IconTooltip>
        ) : null}
        {meetingsEnabled && !inGroup && active ? (
          <MeetingsControl key={active.id} botId={active.id} />
        ) : null}
        {referral && !inGroup && active ? (
          <IconTooltip label={t`Invite a friend`}>
            <Button
              variant="floating"
              size="icon-lg"
              aria-label={t`Invite a friend`}
              onClick={() => setInviteOpen(true)}
              className="app-no-drag"
            >
              <Gift strokeWidth={1.75} className="size-4.5" />
            </Button>
          </IconTooltip>
        ) : null}
      </div>
      {lessonPlan ? (
        <div className="col-span-3 flex min-w-0 justify-center">{lessonPlan}</div>
      ) : null}
      {referral ? (
        <InviteDialog referral={referral} open={inviteOpen} onOpenChange={setInviteOpen} />
      ) : null}
    </div>
  );
}

function MeetingsControl({ botId }: { botId: string }) {
  const { t } = useLingui();
  const { botId: routeBotId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const returningToCalendar =
    routeBotId === botId && searchParams.get(MEETING_CALENDAR_RETURN_PARAM) === "1";
  const [view, setView] = useState<"closed" | "meetings" | "calendar">(
    returningToCalendar ? "calendar" : "closed",
  );
  useEffect(() => {
    if (!returningToCalendar) return;
    const next = new URLSearchParams(searchParams);
    next.delete(MEETING_CALENDAR_RETURN_PARAM);
    setSearchParams(next, { replace: true });
  }, [returningToCalendar, searchParams, setSearchParams]);
  return (
    <>
      <IconTooltip label={t`Meetings`}>
        <Button
          variant="floating"
          size="icon-lg"
          aria-label={t`Meetings`}
          onClick={() => setView("meetings")}
          className="app-no-drag"
        >
          <Video strokeWidth={1.75} className="size-4.5" />
        </Button>
      </IconTooltip>
      {view !== "closed" ? (
        <Suspense>
          <MeetingsDialog
            botId={botId}
            showCalendar={view === "calendar"}
            onClose={() => setView("closed")}
          />
        </Suspense>
      ) : null}
    </>
  );
}
