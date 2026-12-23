import { useEffect, useState } from "react";
import { findMic, listMics, type Mics } from "../audio/devices";
import type { MicDevice } from "../../../shared/types";

/** The option standing for a picked microphone that isn't connected. */
const MISSING = "missing";

interface Props {
  /** Null: Windows' default. */
  value: MicDevice | null;
  onChange(mic: MicDevice | null): void;
}

export function MicSelect({ value, onChange }: Props) {
  const [mics, setMics] = useState<Mics | null>(null);

  useEffect(() => {
    const load = () => void listMics().then(setMics);
    load();
    navigator.mediaDevices.addEventListener("devicechange", load);
    return () => navigator.mediaDevices.removeEventListener("devicechange", load);
  }, []);

  const found = value && mics ? findMic(mics, value) : undefined;
  return (
    <select
      className="mic"
      aria-label="Microphone"
      data-setting="microphone"
      value={value ? (found?.deviceId ?? MISSING) : ""}
      onChange={(e) => {
        const picked = mics?.list.find((d) => d.deviceId === e.target.value);
        if (picked) onChange({ id: picked.deviceId, label: picked.label });
        else if (!e.target.value) onChange(null);
      }}
    >
      <option value="">{mics?.defaultName ? `Windows default (${mics.defaultName})` : "Windows default"}</option>
      {mics?.list.map((device, i) => (
        <option key={device.deviceId} value={device.deviceId}>
          {device.label || `Microphone ${i + 1}`}
        </option>
      ))}
      {value && !found && <option value={MISSING}>{mics ? `${value.label} (not connected)` : value.label}</option>}
    </select>
  );
}
