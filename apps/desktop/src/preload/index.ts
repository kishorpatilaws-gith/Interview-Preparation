import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { DesktopApi, MainEvents } from "../shared/types";

const api: DesktopApi = {
  getSettings: () => ipcRenderer.invoke("settings:get"),
  updateSettings: (patch) => ipcRenderer.invoke("settings:update", patch),
  getModels: () => ipcRenderer.invoke("models:get"),
  chooseFqaDir: () => ipcRenderer.invoke("settings:choose-fqa-dir"),
  getPanelState: () => ipcRenderer.invoke("panel:get-state"),
  recordShortcut: (on) => ipcRenderer.send("shortcuts:record", on),
  setShortcut: (target, value) => ipcRenderer.invoke("shortcuts:set", target, value),
  resetShortcuts: () => ipcRenderer.invoke("shortcuts:reset"),
  getSttConfig: () => ipcRenderer.invoke("stt:config"),
  getSttToken: () => ipcRenderer.invoke("stt:token"),
  reportSttSeconds: (seconds) => ipcRenderer.send("stt:usage", seconds),

  getAccount: () => ipcRenderer.invoke("account:get"),
  signIn: (email, password, create) => ipcRenderer.invoke("account:sign-in", email, password, create),
  signOut: () => ipcRenderer.invoke("account:sign-out"),

  getBackground: () => ipcRenderer.invoke("background:get"),
  addBackgroundFiles: () => ipcRenderer.invoke("background:add-files"),
  saveBackgroundDoc: (id, name, kind, text) => ipcRenderer.invoke("background:save", id, name, kind, text),
  setBackgroundEnabled: (id, enabled) => ipcRenderer.invoke("background:set-enabled", id, enabled),
  removeBackgroundDoc: (id) => ipcRenderer.invoke("background:remove", id),
  saveProfile: (id, name) => ipcRenderer.invoke("profiles:save", id, name),
  applyProfile: (id) => ipcRenderer.invoke("profiles:apply", id),
  removeProfile: (id) => ipcRenderer.invoke("profiles:remove", id),

  getMicAccess: () => ipcRenderer.invoke("setup:mic-access"),
  openMicSettings: () => ipcRenderer.send("setup:open-mic-settings"),

  getUpdateStatus: () => ipcRenderer.invoke("update:status"),
  checkForUpdates: () => ipcRenderer.invoke("update:check"),
  installUpdate: () => ipcRenderer.invoke("update:install"),

  startSession: () => ipcRenderer.invoke("session:start"),
  renameSession: (title) => ipcRenderer.invoke("session:rename", title),
  stopSession: () => ipcRenderer.invoke("session:stop"),
  updateLine: (update) => ipcRenderer.send("session:line", update),
  historyList: (query) => ipcRenderer.invoke("history:list", query),
  historyGet: (id) => ipcRenderer.invoke("history:get", id),
  historyExport: (id) => ipcRenderer.invoke("history:export", id),
  historyDelete: (id) => ipcRenderer.invoke("history:delete", id),
  openSessionPdf: (id) => ipcRenderer.invoke("history:open", id),
  recoverAudio: (speaker) => ipcRenderer.send("audio:recover", speaker),
  logError: (message) => ipcRenderer.send("log:error", message),
  panelReady: () => ipcRenderer.send("panel:ready"),

  ask: (text) => ipcRenderer.invoke("ask", text),
  askLine: (key) => ipcRenderer.invoke("ask:line", key),
  followUp: (text, label) => ipcRenderer.invoke("ask:follow-up", text, label),
  askHelper: (id) => ipcRenderer.invoke("ask:helper", id),
  cancelAsk: () => ipcRenderer.send("ask:cancel"),
  removeShot: (id) => ipcRenderer.send("shots:remove", id),

  practiceStart: (options) => ipcRenderer.invoke("practice:start", options),
  practiceFeedback: (index, answer) => ipcRenderer.invoke("practice:feedback", index, answer),
  practiceFinish: () => ipcRenderer.invoke("practice:finish"),
  practiceCancel: () => ipcRenderer.send("practice:cancel"),
  prepGet: () => ipcRenderer.invoke("prep:get"),
  prepCreate: () => ipcRenderer.invoke("prep:create"),

  finishSnip: (choice) => ipcRenderer.send("snip:finish", choice),
  cancelSnip: () => ipcRenderer.send("snip:cancel"),

  setOpacity: (opacity) => ipcRenderer.send("panel:set-opacity", opacity),
  toggleClickThrough: () => ipcRenderer.send("panel:toggle-click-through"),
  hidePanel: () => ipcRenderer.send("panel:hide"),
  openPath: (target) => ipcRenderer.invoke("shell:open-path", target),
  quit: () => ipcRenderer.send("app:quit"),

  on<E extends keyof MainEvents>(event: E, listener: (payload: MainEvents[E]) => void) {
    const handler = (_event: IpcRendererEvent, payload: MainEvents[E]) => listener(payload);
    ipcRenderer.on(event, handler);
    return () => {
      ipcRenderer.removeListener(event, handler);
    };
  },
};

contextBridge.exposeInMainWorld("api", api);
