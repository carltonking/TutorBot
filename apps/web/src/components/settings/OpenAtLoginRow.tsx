import { Trans, useLingui } from "@lingui/react/macro";
import { Label, Switch } from "@rakazo/ui-web";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useId } from "react";
import { desktopBridge } from "../../lib/platform/desktop";
import { useSave } from "../../lib/query/query";
import { SettingsRow } from "./SettingsRows";

/** A setting of this computer's desktop app, not of the account. */
function openAtLoginQuery() {
  const openAtLogin = desktopBridge()?.openAtLogin;
  return queryOptions({
    queryKey: ["desktop", "openAtLogin"],
    queryFn: () => openAtLogin?.get() ?? false,
    enabled: Boolean(openAtLogin),
  });
}

/** Whether the desktop app starts in the background at login, so reminders arrive on time. */
export function OpenAtLoginRow() {
  const { t } = useLingui();
  const id = useId();
  const query = openAtLoginQuery();
  const read = useQuery(query);
  // The desktop app writes it; nothing on the server changes.
  const change = useSave({
    save: async (open: boolean) => {
      await desktopBridge()?.openAtLogin?.set(open);
    },
    stale: [query.queryKey],
  });
  if (!desktopBridge()?.openAtLogin || read.data === undefined) return null;
  return (
    <SettingsRow
      label={
        <Label htmlFor={id} className="text-body font-normal text-foreground">
          <Trans>Open at login</Trans>
        </Label>
      }
      control={
        <Switch
          id={id}
          data-testid="open-at-login-toggle"
          checked={change.pending && change.input !== undefined ? change.input : read.data}
          disabled={change.pending}
          onCheckedChange={(open) => change.run(open)}
        />
      }
    >
      <p className="text-body-sm text-muted-foreground">
        <Trans>Keeps reminders and class updates coming when the window is closed.</Trans>
      </p>
      {change.error ? (
        <p role="alert" className="text-body-sm text-destructive">
          {t`Could not change this setting. Try again.`}
        </p>
      ) : null}
    </SettingsRow>
  );
}
