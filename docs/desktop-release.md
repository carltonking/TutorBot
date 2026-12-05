# Desktop releases

The `release-desktop` workflow builds, signs, notarizes, attests, and publishes
the Electron app from a `vMAJOR.MINOR.PATCH` tag on `main`. Publishing the
Docker images triggers from the same tag.

## Repository secrets

macOS (required):

| Secret                         | Value                                                                      |
| ------------------------------ | -------------------------------------------------------------------------- |
| `DESKTOP_MAC_CSC_LINK`         | Base64 of the `Developer ID Application` certificate exported as `.p12`    |
| `DESKTOP_MAC_CSC_KEY_PASSWORD` | Password used when exporting the `.p12`                                    |
| `APPLE_API_KEY_ID`             | App Store Connect API key ID (the `XXXXXXXXXX` in `AuthKey_XXXXXXXXXX.p8`) |
| `APPLE_API_ISSUER`             | Issuer ID shown on App Store Connect > Users and Access > Integrations     |
| `APPLE_API_KEY_P8`             | Contents of the `AuthKey_*.p8` file                                        |

The API key needs the Developer role. The workflow writes it to a mode 600 file
in the runner's temp directory for the packaging step and deletes it afterwards.

Windows signs through Azure Artifact Signing once it is configured, logging in
with GitHub OIDC instead of a stored secret. Create a Public Trust certificate
profile, then an app registration with the Artifact Signing Certificate Profile
Signer role on the signing account, and a `desktop-release` environment in the
repository settings. Give the app registration a federated credential whose
subject is exactly the one printed under "Federated token details" in the
release's Azure login step. This repository's OIDC subject includes owner and
repository IDs, so the plain `repo:<owner>/<repo>:environment:desktop-release`
form does not match.

| Secret                        | Value                                           |
| ----------------------------- | ----------------------------------------------- |
| `DESKTOP_WIN_AZURE_TENANT_ID` | Directory (tenant) ID of the app registration   |
| `DESKTOP_WIN_AZURE_CLIENT_ID` | Application (client) ID of the app registration |

| Variable                       | Value                                                                   |
| ------------------------------ | ----------------------------------------------------------------------- |
| `DESKTOP_WIN_SIGNING_ENDPOINT` | The signing account's URI, such as `https://eus.codesigning.azure.net/` |
| `DESKTOP_WIN_SIGNING_ACCOUNT`  | The signing account name                                                |
| `DESKTOP_WIN_SIGNING_PROFILE`  | The certificate profile name                                            |
| `DESKTOP_WIN_PUBLISHER`        | The certificate's common name, exactly as validated                     |

When `DESKTOP_WIN_AZURE_CLIENT_ID` is unset the Windows installer ships
unsigned, and Windows shows a SmartScreen warning on first launch. Unsigned
builds carry no publisher in their update config, so they accept the first
signed update; from then on updates must match the publisher. The release is
only published when every platform produced its installer and update feed.

Account email and Google sign-in (optional; each install's local server uses them):

| Secret                         | Value                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------ |
| `DESKTOP_SMTP_USER`            | The dedicated Gmail address that sends account email, such as `tutorbot.noreply@gmail.com` |
| `DESKTOP_SMTP_PASSWORD`        | That account's Google app password (spaces are fine)                                       |
| `DESKTOP_GOOGLE_CLIENT_ID`     | Client ID of a Google OAuth client of type **Desktop app**                                 |
| `DESKTOP_GOOGLE_CLIENT_SECRET` | That client's secret                                                                       |

Every platform job runs `apps/desktop/scripts/deployment-config.ts` before packaging. It writes
`apps/desktop/build/deployment.json` (git-ignored), which the app ships as
`stack/deployment.json`; the sender is `TutorBot <the SMTP user>`. At every start of This computer
the app copies these settings into the local server's environment (the stack's `.env` for Docker,
the process environment without Docker), and the api and worker read TutorBot's email wording from
`infra/email-copy/tutorbot`, shipped as `stack/email-copy`. A secret that is unset leaves its
feature off: no password reset or verification email without `DESKTOP_SMTP_URL`, no **Continue
with Google** without both Google secrets. Setting only one Google secret fails the build. Google
desktop clients accept the local server's loopback callback,
`http://127.0.0.1:<port>/api/auth/callback/google`, on any port, so no redirect URI is
registered. Anyone with the app can read these values from its resources, so use a throwaway
mailbox and rotate the secrets if they leak.

For a local build, export the same variables before packaging and run the script yourself; it
prints which features are on, never a value:

```sh
read -rs DESKTOP_SMTP_URL && export DESKTOP_SMTP_URL
read -rs DESKTOP_GOOGLE_CLIENT_ID && export DESKTOP_GOOGLE_CLIENT_ID
read -rs DESKTOP_GOOGLE_CLIENT_SECRET && export DESKTOP_GOOGLE_CLIENT_SECRET
pnpm exec tsx apps/desktop/scripts/deployment-config.ts
```

Set a secret from a file without echoing it:

```sh
base64 -i devid.p12 | gh secret set DESKTOP_MAC_CSC_LINK
gh secret set APPLE_API_KEY_P8 < AuthKey_XXXXXXXXXX.p8
```

## Unsigned beta releases

A fork with no signing certificates can publish an unsigned beta. Set the repository variable
`DESKTOP_RELEASE_UNSIGNED` to `true` (or tick **unsigned** when running the workflow by hand) and none of
the secrets above are needed. The workflow then:

- skips macOS signing, notarization and the provisioning profile, Windows Azure signing, and the signature
  checks, and builds an ad-hoc signed universal `.dmg` and `.zip` for Apple silicon and Intel, an unsigned
  Windows installer and a Linux AppImage;
- publishes a GitHub pre-release that is never marked latest;
- bakes in `RAKAZO_DESKTOP_UNSIGNED=1`, so the app never checks for updates. Users download new versions from
  the Releases page ([install guide](install.md)).

Tag, version and changelog validation are unchanged. The images This computer pulls come from
`publish-server-image`, which the same tag triggers: `ghcr.io/<owner>/<repo>/app`, `updater` and `computer`,
tagged `vX.Y.Z` and `latest`, matching the version the desktop app pins. A new GHCR package starts private,
so set each of the three packages to public in the package settings or students cannot pull them.

## Cut a release

Follow `.agents/skills/release/SKILL.md`: one release PR writes the
`CHANGELOG.md` section from the pull requests merged since the last tag and
bumps `version` in `apps/desktop/package.json`. Once it merges, tag the merge
commit `v<version>` and push the tag.

The workflow refuses tags that do not match the desktop version, have no
matching changelog section, are not on `main`, or are not newer than the latest
published release. The release text is that changelog section followed by the
merged pull requests.

## Apple silicon server bundle

The macOS job also builds `rakazo-server-darwin-arm64-<version>.tar.xz` with
`scripts/build-server-bundle.mjs` and publishes it as an asset of the same
release. It holds the API, worker, web server and migrations with their
production dependencies, so This computer can run them without Docker. The app
does not include it; it ships only `server-bundle.json` in its resources, with
the asset's `url`, `sha256`, `size` and `version`, and downloads the bundle when
someone picks This computer. Builds without that file, such as local packaging,
have no bundle to download. The release also publishes that `server-bundle.json`
as an asset, so the previous version can fetch the next bundle as soon as it has
downloaded the update.
