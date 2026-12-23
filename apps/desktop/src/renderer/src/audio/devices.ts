import type { MicDevice } from "../../../shared/types";

export interface Mics {
  /** The real microphones, without Windows' "default" and "communications" aliases. */
  list: MediaDeviceInfo[];
  /** What Windows' default is now; "" if unknown. */
  defaultName: string;
}

export async function listMics(): Promise<Mics> {
  const inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput");
  return {
    list: inputs.filter((d) => d.deviceId && d.deviceId !== "default" && d.deviceId !== "communications"),
    defaultName: inputs.find((d) => d.deviceId === "default")?.label.replace(/^Default - /, "") ?? "",
  };
}

/** The picked microphone among those connected: by its id, or else by its name, as an id can change. */
export function findMic(mics: Mics, picked: MicDevice): MediaDeviceInfo | undefined {
  return mics.list.find((d) => d.deviceId === picked.id) ?? mics.list.find((d) => d.label === picked.label);
}
