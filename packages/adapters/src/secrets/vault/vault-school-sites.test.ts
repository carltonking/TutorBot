import { encodeLoginSecret } from "@rakazo/contracts";
import { describe, expect, it, vi } from "vitest";
import { hasSyncLogin } from "../../assignments/assignment-sync.js";
import { loadSchoolSitesNote } from "../../runs/assembly/school-sites-note.js";
import { listBotSecrets, storeBotSecret } from "../bot-secrets.js";
import { fakeDatabase } from "../bot-secrets.test-support.js";
import { EncryptedSecretStore } from "../secrets.js";

vi.mock("@rakazo/db", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordAuditEvent: vi.fn(async () => {}),
}));

const scope = { userId: "user-1", spaceId: "space-1" };
const bot = { ...scope, botId: "bot-1" };
const secretStore = new EncryptedSecretStore("test-only-encryption-key");
const value = encodeLoginSecret({
  fields: [
    { label: "Username", value: "student", hidden: false },
    { label: "Password", value: "fake-password-SENTINEL-1", hidden: true },
  ],
});

function saveLogin(
  db: ReturnType<typeof fakeDatabase>,
  name: string,
  origin: string,
  options: Partial<Parameters<typeof storeBotSecret>[0]> = {},
) {
  return storeBotSecret({
    prisma: db.prisma,
    secretStore,
    scope,
    destination: { name, origin, auth: { type: "login" } },
    plaintext: value,
    ...options,
  });
}

const brightspace = { platform: "brightspace", url: "https://learn.example.edu/d2l/home" } as const;

describe("school sites", () => {
  it("shows bots each school site they may use, with the page to open and the login for it", async () => {
    const db = fakeDatabase();
    await saveLogin(db, "github", "https://github.com");
    await saveLogin(db, "brightspace", "https://learn.example.edu", {
      school: brightspace,
      alsoOn: ["https://sso.example.edu"],
    });
    await saveLogin(db, "moodle", "https://moodle.example.edu", {
      school: { platform: "moodle", url: "https://moodle.example.edu" },
      policy: "off",
    });

    const note = await loadSchoolSitesNote(db.prisma, bot);
    expect(note).toContain("- Brightspace: https://learn.example.edu/d2l/home (login brightspace)");
    expect(note).toContain("request_takeover");
    expect(note).not.toContain("moodle");
    expect(note).not.toContain("github");
    expect(await listBotSecrets(db.prisma, secretStore, bot)).toContainEqual(
      expect.objectContaining({
        name: "brightspace",
        alsoOn: ["https://sso.example.edu"],
        schoolSite: { platform: "Brightspace", url: brightspace.url },
      }),
    );
  });

  it("adds no note for a user without school sites", async () => {
    const db = fakeDatabase();
    await saveLogin(db, "github", "https://github.com");
    expect(await loadSchoolSitesNote(db.prisma, bot)).toBeUndefined();
  });

  it("lets the assignment sync use a login the Counselor saved in chat, but not a blocked one", async () => {
    const db = fakeDatabase();
    await saveLogin(db, "moodle", "https://moodle.example.edu", { policy: "off" });
    expect(await hasSyncLogin(db.prisma, scope, bot.botId)).toBe(false);
    await saveLogin(db, "albert", "https://albert.example.edu");
    expect(await hasSyncLogin(db.prisma, scope, bot.botId)).toBe(true);
  });

  it("marks only a login whose page is on its own site, and never from a bot", async () => {
    const db = fakeDatabase();
    const other = { platform: "other", url: "https://elsewhere.example.edu" } as const;
    await expect(
      saveLogin(db, "site", "https://learn.example.edu", { school: other }),
    ).rejects.toThrow("HTTPS page on its login's site");
    await expect(
      saveLogin(db, "site", "https://learn.example.edu", {
        school: { platform: "other", url: "http://learn.example.edu" },
      }),
    ).rejects.toThrow("HTTPS page on its login's site");
    await expect(
      saveLogin(db, "site", "https://learn.example.edu", { scope: bot, school: brightspace }),
    ).rejects.toThrow("This item can't be used that way");
    expect(db.rows()).toEqual([]);
  });
});
