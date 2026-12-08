import { spawn } from "node:child_process";
import path from "node:path";
import { app } from "electron";
import { permissionTarget } from "../desktop-state.js";
import { handleIpc } from "../ipc/ipc.js";
import { createSystemSpeech } from "./system-speech.js";

/** Dictation through macOS's own recognizer, run by a helper the app ships. */
export function registerSystemSpeech() {
  // Installed builds ship the helper as an extra resource; `pnpm build` compiles it for development.
  const helper = app.isPackaged
    ? path.join(process.resourcesPath, "speech", "rakazo-speech")
    : path.join(app.getAppPath(), "build", "speech", "rakazo-speech");
  const speech = createSystemSpeech(permissionTarget, (language) =>
    spawn(helper, [language], { stdio: "pipe" }),
  );
  handleIpc("desktop.speech.start", (event, language, session) =>
    speech.start(event, language, session),
  );
  handleIpc("desktop.speech.stop", (event, session) => speech.stop(event, session));
  handleIpc("desktop.speech.abort", (event, session) => speech.abort(event, session));
}
