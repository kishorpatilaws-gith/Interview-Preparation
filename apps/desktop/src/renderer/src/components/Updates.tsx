import type { ReactNode } from "react";
import type { UpdateStatus } from "../../../shared/types";

interface Props {
  status: UpdateStatus | null;
  /** A session is running, so Restart would end it. */
  inSession: boolean;
  onCheck(): void;
  onInstall(): void;
}

export function UpdatesSection({ status, inSession, onCheck, onInstall }: Props) {
  if (!status) return null;
  const checked = status.checkedAt
    ? ` · checked ${new Date(status.checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
    : "";
  let text: string;
  let action: ReactNode = null;
  switch (status.state) {
    case "unsupported":
      text = "Updates apply to the installed app, not development builds.";
      break;
    case "idle":
    case "checking":
      text = "Checking for updates…";
      break;
    case "current":
      text = `Up to date${checked}`;
      action = <button onClick={onCheck}>Check now</button>;
      break;
    case "waiting":
      text = `Version ${status.version} is available. It downloads when this session ends.`;
      break;
    case "downloading":
      text = `Downloading version ${status.version}… ${status.percent}%`;
      break;
    case "ready":
      text = `Version ${status.version} is ready. It installs when you quit.`;
      action = (
        <button disabled={inSession} onClick={onInstall} title={inSession ? "Restart after the session" : undefined}>
          Restart now
        </button>
      );
      break;
    case "error":
      text = status.message;
      action = <button onClick={onCheck}>Try again</button>;
      break;
  }
  return (
    <div className="field updates">
      <span>Version {status.current}</span>
      <div className="row">
        <small className={status.state === "error" ? "error" : undefined}>{text}</small>
        {action}
      </div>
    </div>
  );
}
