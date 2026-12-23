import { contextBridge, ipcRenderer } from "electron";
import type { LabApi } from "../shared/types";

const api: LabApi = {
  getConfig: () => ipcRenderer.invoke("lab:config"),
  runCaptureTest: () => ipcRenderer.invoke("capture:test"),
  setProtection: (on) => ipcRenderer.invoke("capture:set", on),
  makeSamplePdf: () => ipcRenderer.invoke("fqa:sample"),
  openPath: (target) => ipcRenderer.invoke("shell:open", target),
  saveResults: (data) => ipcRenderer.invoke("results:save", data),
  onHotkey: (callback) => {
    ipcRenderer.on("hotkeys:pressed", (_event, press) => callback(press));
  },
  onPushToTalk: (callback) => {
    ipcRenderer.on("ptt", (_event, event) => callback(event));
  },
};

contextBridge.exposeInMainWorld("lab", api);
