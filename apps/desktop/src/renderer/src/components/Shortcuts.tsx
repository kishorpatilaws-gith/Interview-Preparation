import { holdKeyLabel, shortcut } from "../format";
import type { Hotkeys } from "../../../shared/types";

/** Every shortcut and what it does, as Settings and the first-run setup list them. */
export function ShortcutList({ hotkeys, holdKey }: { hotkeys: Hotkeys; holdKey: string }) {
  return (
    <dl className="shortcuts">
      <dt>{shortcut(hotkeys.answer)}</dt>
      <dd>Answer the latest question (with any stacked screenshots)</dd>
      <dt>{shortcut(hotkeys.snip)}</dt>
      <dd>Snip part of the screen and answer it</dd>
      <dt>{shortcut(hotkeys.multiSnip)}</dt>
      <dd>Snip and add to the stack for the next question</dd>
      <dt>Hold {holdKeyLabel(holdKey)}</dt>
      <dd>Say a question; it's asked when you let go</dd>
      <dt>
        {shortcut(hotkeys.scrollUp)} / {shortcut(hotkeys.scrollDown)}
      </dt>
      <dd>Scroll the answers up / down, without clicking the panel</dd>
      <dt>{shortcut(hotkeys.clickThrough)}</dt>
      <dd>Click-through on / off</dd>
      <dt>
        {shortcut(hotkeys.moveLeft)} / {shortcut(hotkeys.moveRight)} / {shortcut(hotkeys.moveUp)} /{" "}
        {shortcut(hotkeys.moveDown)}
      </dt>
      <dd>Move the panel, even with click-through on</dd>
      <dt>
        {shortcut(hotkeys.opacityUp)} / {shortcut(hotkeys.opacityDown)}
      </dt>
      <dd>More solid / more see-through</dd>
      <dt>{shortcut(hotkeys.togglePanel)}</dt>
      <dd>Show / hide the panel (any time)</dd>
    </dl>
  );
}
