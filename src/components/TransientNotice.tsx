"use client";

import gallery from "./gallery.module.css";
import { Button } from "./ui/Button";
import { ErrorNote } from "./ui/ErrorNote";
import { IconButton } from "./ui/IconButton";
import { XIcon } from "./ui/icons";
import type { NoticeAction, NoticeTone } from "./use-transient-notice";

/** A page's transient notice in the look of its tone: a success in the
 * page's quiet notice, a warning or a failure as the application's failure
 * note, dismissable, since it stays until it is dismissed or replaced. One
 * that offers an action stays as long, so a success with one is dismissable
 * too, and so is one its page keeps up (`stays`). */
export function TransientNotice({
  notice,
  tone,
  action = null,
  stays = false,
  onDismiss,
}: {
  notice: string | null;
  tone: NoticeTone;
  action?: NoticeAction | null;
  stays?: boolean;
  onDismiss: () => void;
}) {
  if (notice === null) return null;
  const act = action && <Button onClick={action.onAct}>{action.label}</Button>;
  if (tone === "ok" && (act || stays)) {
    return (
      <div className={gallery.notice} data-offers>
        <span role="status">{notice}</span>
        {act}
        <IconButton action="Dismiss" icon={<XIcon />} onClick={onDismiss} />
      </div>
    );
  }
  if (tone === "ok") {
    return (
      <div className={gallery.notice} role="status">
        {notice}
      </div>
    );
  }
  return (
    <ErrorNote tone={tone} message={notice} onDismiss={onDismiss}>
      {act}
    </ErrorNote>
  );
}
