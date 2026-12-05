/**
 * Settings a release build bakes into the app (`<resources>/stack/deployment.json`, written by
 * `scripts/deployment-config.ts` from the release secrets) so every install's local server can
 * send account email and offer Google sign-in. Every value is optional: a missing or unusable one
 * leaves its feature off and never stops the stack from starting.
 */
export const DEPLOYMENT_FILE = "deployment.json";

export interface DeploymentConfig {
  smtpUrl?: string;
  emailFrom?: string;
  googleClientId?: string;
  googleClientSecret?: string;
}

/** Written single-quoted into the stack's `.env`, where Compose takes a quoted value literally. */
const ENV_SAFE = /^[^'\\\r\n]+$/;

function usableSmtpUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (url.protocol === "smtps:" || url.protocol === "smtp:") && Boolean(url.password);
}

/** The build side: the release secrets as the config file holds them, leaving out unset ones. */
export function releaseDeploymentConfig(env: Record<string, string | undefined>): DeploymentConfig {
  const read = (name: string) => {
    const value = env[name]?.trim() || undefined;
    if (value !== undefined && !ENV_SAFE.test(value))
      throw new Error(`${name} cannot contain quotes, backslashes or line breaks.`);
    return value;
  };
  const config: DeploymentConfig = {};
  const smtpUrl = read("DESKTOP_SMTP_URL");
  if (smtpUrl !== undefined) {
    const user = usableSmtpUrl(smtpUrl) ? safeDecode(new URL(smtpUrl).username) : undefined;
    if (!user?.includes("@") || !ENV_SAFE.test(user) || /[<>\s]/.test(user))
      throw new Error(
        "DESKTOP_SMTP_URL must look like smtps://<address>:<password>@<host>:<port>, with the address URL-encoded.",
      );
    config.smtpUrl = smtpUrl;
    config.emailFrom = `TutorBot <${user}>`;
  }
  const googleClientId = read("DESKTOP_GOOGLE_CLIENT_ID");
  const googleClientSecret = read("DESKTOP_GOOGLE_CLIENT_SECRET");
  if ((googleClientId === undefined) !== (googleClientSecret === undefined))
    throw new Error("Set DESKTOP_GOOGLE_CLIENT_ID and DESKTOP_GOOGLE_CLIENT_SECRET together.");
  if (googleClientId !== undefined && googleClientSecret !== undefined)
    Object.assign(config, { googleClientId, googleClientSecret });
  return config;
}

/**
 * Values derived from the secrets that a CI log would not hide by itself: it masks each secret
 * as a whole, never the decoded address and password inside the SMTP URL.
 */
export function deploymentMasks(config: DeploymentConfig): string[] {
  if (config.smtpUrl === undefined) return [];
  const url = new URL(config.smtpUrl);
  return [safeDecode(url.username), safeDecode(url.password)].filter((value): value is string =>
    Boolean(value),
  );
}

function safeDecode(value: string): string | undefined {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

/** The runtime side: what the local API and worker read, from the parsed config file. */
export function deploymentEnv(raw: unknown): Record<string, string> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const field = (name: keyof DeploymentConfig) => {
    const value: unknown = (raw as Record<string, unknown>)[name];
    return typeof value === "string" && value.trim() === value && ENV_SAFE.test(value)
      ? value
      : undefined;
  };
  const env: Record<string, string> = {};
  const smtpUrl = field("smtpUrl");
  const emailFrom = field("emailFrom");
  // The server refuses to start with SMTP but no sender, so the pair goes in together or not at all.
  if (smtpUrl && emailFrom && usableSmtpUrl(smtpUrl))
    Object.assign(env, { EMAIL_PROVIDER: "smtp", SMTP_URL: smtpUrl, EMAIL_FROM: emailFrom });
  const googleClientId = field("googleClientId");
  const googleClientSecret = field("googleClientSecret");
  if (googleClientId && googleClientSecret)
    Object.assign(env, {
      GOOGLE_CLIENT_ID: googleClientId,
      GOOGLE_CLIENT_SECRET: googleClientSecret,
    });
  return env;
}

/** Parses the config file's contents; anything unreadable counts as no settings. */
export function parseDeploymentFile(contents: string | null): Record<string, string> {
  if (contents === null) return {};
  try {
    return deploymentEnv(JSON.parse(contents));
  } catch (error) {
    // A parse error quotes the file, which holds secrets, so it is never logged.
    if (error instanceof SyntaxError) return {};
    throw error;
  }
}
