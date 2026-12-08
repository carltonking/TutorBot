import type { PrismaClient } from "@rakazo/db";
import type { BotSecretScope } from "../../secrets/bot-secrets.js";
import {
  savedSchoolSite,
  schoolSite,
  schoolSiteName,
  usableVaultFields,
} from "../../secrets/vault/vault-access.js";
import { formatSchoolSitesNote } from "./run-instructions.prompt.js";

/** The school sites this run's bot may sign in to, or nothing when the user has none it may use. */
export async function loadSchoolSitesNote(
  prisma: Pick<PrismaClient, "vaultCredential" | "spaceSettingOverride">,
  scope: BotSecretScope,
  disabled?: ReadonlySet<string>,
): Promise<string | undefined> {
  const rows = await prisma.vaultCredential.findMany({
    where: { ...(await usableVaultFields(prisma, scope)), schoolPlatform: { not: null } },
    select: { name: true, ...schoolSite },
    orderBy: { createdAt: "asc" },
  });
  const sites = rows.flatMap((row) => {
    const site = savedSchoolSite(row);
    return site
      ? [{ platform: schoolSiteName(site.platform), url: site.url, login: row.name }]
      : [];
  });
  return sites.length ? formatSchoolSitesNote(sites, disabled) : undefined;
}
