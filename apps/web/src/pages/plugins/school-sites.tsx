import { Trans, useLingui } from "@lingui/react/macro";
import type { BotSecretMetadata, LoginFieldInput, SchoolPlatformId } from "@rakazo/contracts";
import { DEFAULT_LOGIN_FIELD_LABELS, encodeLoginSecret, LoginSecretValue } from "@rakazo/contracts";
import {
  SCHOOL_PLATFORMS,
  schoolPlatform,
  schoolSiteAddress,
  schoolSiteLogin,
  schoolSiteUrl,
} from "@rakazo/core";
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  Label,
  OptionSelect,
  SectionHeading,
  Switch,
} from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ROW_SHELL } from "../../components/integrations/plugin-marketplace";
import { LoginFieldsInput } from "../../components/vault/LoginFieldsInput";
import { useSave, useSpaceQueries } from "../../lib/query/query";
import { errorText } from "../../lib/query/user-error";
import { ConnectorIcon } from "./parts";

type SchoolSiteItem = BotSecretMetadata & { school: NonNullable<BotSecretMetadata["school"]> };

/** A school site's login fields: username and password, or only an email for a Google or SSO sign-in. */
function blankLogin(passwordless: boolean): LoginFieldInput[] {
  // A site the student signs in to with Google or their school's SSO keeps no password: the
  // student signs in themselves when the bot asks, and the email only names the account.
  const labels = passwordless ? DEFAULT_LOGIN_FIELD_LABELS.slice(0, 1) : DEFAULT_LOGIN_FIELD_LABELS;
  return labels.map((label, index) => ({ label, value: "", hidden: index > 0 }));
}

/**
 * The student's school sites: logins in the Vault that every bot opens and signs in to in its
 * browser, so any school's learning platform works without an app the school has to approve.
 */
export function SchoolSites() {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const list = useQuery(queries.vault.list.queryOptions({ input: {} }));
  const sites = (list.data ?? []).filter((item): item is SchoolSiteItem => Boolean(item.school));
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<SchoolSiteItem | null>(null);
  const remove = useSave({
    save: async (name: string, rpc) => rpc.vault.remove({ name }),
    stale: [queries.vault.key()],
    onSaved: () => setRemoving(null),
  });
  const siteName = (platform: SchoolPlatformId) =>
    platform === "other" ? t`School site` : schoolPlatform(platform).name;

  return (
    <section data-testid="school-sites" className="mb-8">
      <div className="mb-2 flex items-center justify-between gap-3 px-2.5">
        <SectionHeading as="h2">
          <Trans>School sites</Trans>
        </SectionHeading>
        <Button
          variant="secondary"
          size="sm"
          data-testid="school-site-add"
          onClick={() => setAdding(true)}
        >
          <Plus data-icon="inline-start" />
          <Trans>Add school site</Trans>
        </Button>
      </div>
      {sites.length ? (
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {sites.map((item) => {
            const name = siteName(item.school.platform);
            return (
              <li key={item.name} className={ROW_SHELL} data-testid="school-site">
                <ConnectorIcon name={name} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-body-lg font-medium text-foreground">{name}</div>
                  <div className="truncate text-body-sm text-muted-foreground">
                    {schoolSiteAddress(item.school.url)}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t`Remove ${name}`}
                  className="shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive active:bg-destructive/20 dark:hover:bg-destructive/20 dark:active:bg-destructive/30"
                  onClick={() => {
                    remove.reset();
                    setRemoving(item);
                  }}
                >
                  <Trash2 />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {adding ? <AddSchoolSite onClose={() => setAdding(false)} /> : null}
      <ConfirmDialog
        open={removing !== null}
        onCancel={() => setRemoving(null)}
        title={removing ? t`Remove ${siteName(removing.school.platform)}?` : ""}
        description={<Trans>Its saved login is deleted from the Vault.</Trans>}
        error={remove.error ? errorText(remove.error, t`Could not remove the school site`) : null}
        busy={remove.pending}
        onConfirm={() => removing && remove.run(removing.name)}
        confirmLabel={remove.pending ? <Trans>Removing…</Trans> : <Trans>Remove</Trans>}
      />
    </section>
  );
}

function AddSchoolSite({ onClose }: { onClose: () => void }) {
  const { t } = useLingui();
  const ids = useId();
  const queries = useSpaceQueries();
  const [platformId, setPlatformId] = useState<SchoolPlatformId | null>(null);
  const [address, setAddress] = useState("");
  const [signInShown, setSignInShown] = useState(false);
  const [signInPage, setSignInPage] = useState("");
  const [passwordless, setPasswordless] = useState(false);
  const displayLabels = passwordless ? [t`Email`] : [t`Username`, t`Password`];
  const [login, setLogin] = useState<LoginFieldInput[]>(() => blankLogin(false));
  const platform = platformId ? schoolPlatform(platformId) : undefined;
  const url = platformId ? schoolSiteUrl(platformId, address) : undefined;
  const sites = platformId && url ? schoolSiteLogin(platformId, url, signInPage) : undefined;
  const value = LoginSecretValue.safeParse({ fields: login });
  const add = useSave({
    save: async (_input: undefined, rpc) => {
      if (!platformId || !url || !sites || !value.success) return;
      // The login is cleared as the save starts, so it is held only while typed.
      setLogin((fields) => fields.map((field) => ({ ...field, value: "" })));
      await rpc.vault.put({
        destination: { origin: sites.origin, auth: { type: "login" } },
        value: encodeLoginSecret(value.data),
        ...(platformId === "other" ? {} : { title: schoolPlatform(platformId).name }),
        alsoOn: sites.alsoOn,
        school: { platform: platformId, url },
      });
    },
    stale: [queries.vault.key()],
    onSaved: onClose,
    closesScreen: true,
  });
  const addressInvalid = address.trim() !== "" && !url;
  const signInInvalid = Boolean(url) && !sites;
  const ready = Boolean(url && sites && value.success);

  return (
    <Dialog open onOpenChange={(open) => !open && !add.pending && onClose()}>
      <DialogContent data-testid="school-site-dialog" className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) add.run(undefined);
          }}
        >
          <DialogHeader>
            <DialogTitle className="pe-8 text-body-lg">
              <Trans>Add school site</Trans>
            </DialogTitle>
          </DialogHeader>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={`${ids}-platform`}>
                <Trans>Platform</Trans>
              </FieldLabel>
              <OptionSelect<SchoolPlatformId>
                id={`${ids}-platform`}
                data-testid="school-site-platform"
                disabled={add.pending}
                value={platformId}
                placeholder={t`Choose your platform`}
                onValueChange={setPlatformId}
                options={SCHOOL_PLATFORMS.map((entry) => ({
                  value: entry.id,
                  label: entry.id === "other" ? t`Other` : entry.name,
                }))}
              />
            </Field>
            {platform ? (
              <>
                <Field>
                  <FieldLabel htmlFor={`${ids}-address`}>
                    <Trans>Address</Trans>
                  </FieldLabel>
                  <Input
                    id={`${ids}-address`}
                    data-testid="school-site-address"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={add.pending || Boolean(platform.url)}
                    placeholder={platform.example}
                    value={platform.url ?? address}
                    aria-invalid={addressInvalid || undefined}
                    onChange={(event) => setAddress(event.target.value)}
                  />
                  {addressInvalid ? (
                    <FieldDescription className="text-destructive">
                      <Trans>Enter your school's HTTPS address.</Trans>
                    </FieldDescription>
                  ) : url && !platform.url && url !== address.trim() ? (
                    <FieldDescription className="break-all">{url}</FieldDescription>
                  ) : null}
                </Field>
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor={`${ids}-passwordless`} className="text-body-sm">
                    <Trans>I sign in with Google or my school's SSO</Trans>
                  </Label>
                  <Switch
                    id={`${ids}-passwordless`}
                    data-testid="school-site-passwordless"
                    checked={passwordless}
                    disabled={add.pending}
                    onCheckedChange={(checked) => {
                      setPasswordless(checked);
                      setLogin(blankLogin(checked));
                    }}
                  />
                </div>
                {passwordless ? (
                  <FieldDescription>
                    <Trans>
                      No password is saved. When the site asks you to sign in, the bot hands you its
                      browser to finish.
                    </Trans>
                  </FieldDescription>
                ) : null}
                <LoginFieldsInput
                  fields={login}
                  fixedLabels
                  displayLabels={displayLabels}
                  disabled={add.pending}
                  onChange={setLogin}
                />
                {signInShown ? (
                  <Field>
                    <FieldLabel htmlFor={`${ids}-sign-in`}>
                      <Trans>Sign-in page</Trans>
                    </FieldLabel>
                    <Input
                      id={`${ids}-sign-in`}
                      data-testid="school-site-sign-in"
                      autoComplete="off"
                      spellCheck={false}
                      disabled={add.pending}
                      placeholder="https://login.yourschool.edu"
                      value={signInPage}
                      aria-invalid={signInInvalid || undefined}
                      onChange={(event) => setSignInPage(event.target.value)}
                    />
                    {signInInvalid ? (
                      <FieldDescription className="text-destructive">
                        <Trans>Enter the sign-in page as an HTTPS address.</Trans>
                      </FieldDescription>
                    ) : null}
                  </Field>
                ) : (
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="self-start px-0 text-muted-foreground"
                    onClick={() => setSignInShown(true)}
                  >
                    <Trans>Add sign-in page</Trans>
                  </Button>
                )}
              </>
            ) : null}
          </FieldGroup>
          {add.error ? (
            <p role="alert" className="text-body-sm text-destructive">
              {errorText(add.error, t`Could not save the school site`)}
            </p>
          ) : null}
          <div className="mt-1 flex justify-end">
            <Button type="submit" data-testid="school-site-save" disabled={!ready || add.pending}>
              {add.pending ? <Trans>Saving…</Trans> : <Trans>Save</Trans>}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
