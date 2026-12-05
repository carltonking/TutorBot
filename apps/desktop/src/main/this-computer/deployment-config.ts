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

/**
 * The SMTP secret as people tend to paste it: an unencoded "@" in the address, the spaces Google
 * shows inside an app password, or no port. Rewritten into one URL with both parts encoded.
 */
export function normalizeSmtpUrl(value: string): string {
  const match = /^(smtps?):\/\/(.+)@([^@/]+?)(?::(\d+))?\/?$/i.exec(value.trim());
  if (!match) return value;
  const [, scheme = "", credentials = "", host = "", port] = match;
  const split = credentials.indexOf(":");
  if (split < 1) return value;
  let user: string;
  let password: string;
  try {
    user = decodeURIComponent(credentials.slice(0, split)).trim();
    password = decodeURIComponent(credentials.slice(split + 1)).replace(/\s+/g, "");
  } catch {
    // A broken escape is left for the check below to refuse, rather than guessed at.
    return value;
  }
  const secure = scheme.toLowerCase() === "smtps";
  return `${scheme.toLowerCase()}://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port ?? (secure ? "465" : "587")}`;
}

function usableSmtpUrl(value: string): boolean {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (url.protocol === "smtps:" || url.protocol === "smtp:") && Boolean(url.password);
}

/** Which part of an unusable SMTP URL is wrong, without repeating any of it. */
function smtpUrlProblem(value: string): string {
  const fix =
    "Easier: set DESKTOP_SMTP_USER (the address) and DESKTOP_SMTP_PASSWORD (the app password).";
  if (!/^smtps?:\/\//i.test(value)) return `DESKTOP_SMTP_URL must start with smtps://. ${fix}`;
  if (!value.includes("@")) return `DESKTOP_SMTP_URL has no address or server part. ${fix}`;
  if (!URL.canParse(value)) return `DESKTOP_SMTP_URL is not a valid address. ${fix}`;
  const url = new URL(value);
  if (!url.password) return `DESKTOP_SMTP_URL has no password after the address. ${fix}`;
  return `DESKTOP_SMTP_URL's address must be a whole email address, such as name@gmail.com. ${fix}`;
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
  const smtpUser = read("DESKTOP_SMTP_USER");
  const smtpPassword = read("DESKTOP_SMTP_PASSWORD");
  if ((smtpUser === undefined) !== (smtpPassword === undefined))
    throw new Error("Set DESKTOP_SMTP_USER and DESKTOP_SMTP_PASSWORD together.");
  if (smtpUser !== undefined && !smtpUser.includes("@"))
    throw new Error("DESKTOP_SMTP_USER must be the whole sending address, such as name@gmail.com.");
  // A separate address and app password are the easy way to set this; the URL form still works.
  const pasted =
    smtpUser !== undefined && smtpPassword !== undefined
      ? `smtps://${encodeURIComponent(smtpUser)}:${encodeURIComponent(smtpPassword.replace(/\s+/g, ""))}@smtp.gmail.com:465`
      : read("DESKTOP_SMTP_URL");
  const smtpUrl = pasted === undefined ? undefined : normalizeSmtpUrl(pasted);
  if (smtpUrl !== undefined) {
    const user = usableSmtpUrl(smtpUrl) ? safeDecode(new URL(smtpUrl).username) : undefined;
    if (!user?.includes("@") || !ENV_SAFE.test(user) || /[<>\s]/.test(user))
      throw new Error(smtpUrlProblem(smtpUrl));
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
