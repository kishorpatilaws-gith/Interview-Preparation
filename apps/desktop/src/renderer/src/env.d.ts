import type { DesktopApi, PanelHooks } from "../../shared/types";

declare global {
  interface Window {
    api: DesktopApi;
    panelHooks: PanelHooks;
  }
}
