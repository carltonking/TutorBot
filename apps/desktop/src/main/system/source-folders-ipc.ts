import { app, dialog } from "electron";
import { desktop, permissionTarget } from "../desktop-state.js";
import { handleIpc } from "../ipc/ipc.js";
import { createSourceFolders } from "./source-folders.js";

/** Lets the app window link folders to bots and hears when their files change. */
export function registerSourceFolders(userDataDir: string) {
  const sourceFolders = createSourceFolders({
    userDataDir,
    origin: () => {
      const target = permissionTarget();
      return target ? new URL(target.url).origin : null;
    },
    chooseFolder: async () => {
      const win = desktop.mainWindow;
      const options = { properties: ["openDirectory" as const] };
      const result = await (win && !win.isDestroyed()
        ? dialog.showOpenDialog(win, options)
        : dialog.showOpenDialog(options));
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
    notify: (folderId) => {
      const win = desktop.mainWindow;
      if (win && !win.isDestroyed())
        win.webContents.send("desktop.sourceFolders.changed", folderId);
    },
  });
  app.on("will-quit", () => sourceFolders.close());
  handleIpc("desktop.sourceFolders.link", (_event, botId, spaceId) =>
    sourceFolders.link(botId, spaceId),
  );
  handleIpc("desktop.sourceFolders.list", () => sourceFolders.list());
  handleIpc("desktop.sourceFolders.files", (_event, folderId) => sourceFolders.files(folderId));
  handleIpc("desktop.sourceFolders.read", (_event, folderId, relativePath) =>
    sourceFolders.read(folderId, relativePath),
  );
  handleIpc("desktop.sourceFolders.unlink", (_event, folderId) => sourceFolders.unlink(folderId));
}
