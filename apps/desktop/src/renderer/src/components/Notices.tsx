import { useEffect } from "react";
import type { NoticeItem } from "../state";

interface Props {
  notices: NoticeItem[];
  onDismiss(id: number): void;
  onOpen(path: string): void;
}

export function Notices({ notices, onDismiss, onOpen }: Props) {
  if (!notices.length) return null;
  return (
    <div className="notices" role="status">
      {notices.map((notice) => (
        <NoticeRow key={notice.id} notice={notice} onDismiss={onDismiss} onOpen={onOpen} />
      ))}
    </div>
  );
}

function NoticeRow({ notice, onDismiss, onOpen }: { notice: NoticeItem } & Omit<Props, "notices">) {
  useEffect(() => {
    const ms = notice.path ? 20_000 : notice.level === "error" ? 15_000 : 8_000;
    const timer = window.setTimeout(() => onDismiss(notice.id), ms);
    return () => window.clearTimeout(timer);
  }, [notice.id]);

  return (
    <div className={`notice ${notice.level}`}>
      <span>{notice.text}</span>
      {notice.path && (
        <button className="link" onClick={() => onOpen(notice.path!)}>
          Open
        </button>
      )}
      <button className="icon small" aria-label="Dismiss" onClick={() => onDismiss(notice.id)}>
        ×
      </button>
    </div>
  );
}
