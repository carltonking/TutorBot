// Writes build/deployment.json, which electron-builder ships as the app's stack/deployment.json, from
// DESKTOP_SMTP_USER and DESKTOP_SMTP_PASSWORD (or DESKTOP_SMTP_URL), DESKTOP_GOOGLE_CLIENT_ID and DESKTOP_GOOGLE_CLIENT_SECRET (the release
// workflow's secrets; set the same variables for a local build). Unset ones are left out, which
// leaves that feature off. Run before electron-builder; it never prints a value. The file is
// git-ignored: never commit it.
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  DEPLOYMENT_FILE,
  deploymentMasks,
  releaseDeploymentConfig,
} from "../src/main/this-computer/deployment-config.js";

const config = releaseDeploymentConfig(process.env);
if (process.env.GITHUB_ACTIONS === "true") {
  for (const value of deploymentMasks(config)) console.log(`::add-mask::${value}`);
}
const output = path.resolve(import.meta.dirname, "..", "build", DEPLOYMENT_FILE);
mkdirSync(path.dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(config)}\n`, { mode: 0o600 });
chmodSync(output, 0o600);
const on = (enabled: boolean) => (enabled ? "on" : "off");
console.log(
  `Wrote ${DEPLOYMENT_FILE}: account email ${on(config.smtpUrl !== undefined)}, Google sign-in ${on(config.googleClientId !== undefined)}.`,
);
