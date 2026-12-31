"use client";

import Link from "next/link";
import type { MapWithLayers } from "@/lib/metadata/maps";
import { StageButton } from "../../map/StageStack";
import stack from "../../map/StageStack.module.css";
import { BackIcon, RedoIcon, SparkleIcon, UndoIcon } from "../../ui/icons";
import { ToolsIcon } from "../../ui/operation-icons";
import type { AssistantDoorProps } from "../assistant/AssistantDoor";
import { doorName } from "../assistant/waiting-dot";
import dot from "../assistant/WaitingDot.module.css";
import { toolsDoor, type ToolsDoorState } from "../drawer/ToolsControl";
import { useWaits } from "../unsaved/use-waits";
import { PublishDoor } from "../PublishDoor";
import { useSignedInSqlName } from "../../sharing/signed-in";
import { historyControl, pressable, type Drawing, type HistoryDirection, type HistoryOff, type SharedHistory } from "../shared-history";
import styles from "./PhoneChrome.module.css";

/**
 * What stands over the map on a phone in place of the header: one row with
 * the way back to Maps, the map's name and Publish, and at the right the two
 * helpers over Undo and Redo. The name can be read here, not changed.
 */
export function PhoneChrome({
  map,
  history,
  saving = false,
  off = null,
  drawing = null,
  onUndo,
  onRedo,
  assistant,
  tools,
  onPublishChange,
}: {
  map: MapWithLayers;
  history: SharedHistory;
  /** A save is on its way. */
  saving?: boolean;
  /** Why Undo and Redo are off, when they are. */
  off?: HistoryOff | null;
  drawing?: Drawing;
  onUndo: () => void;
  onRedo: () => void;
  assistant: AssistantDoorProps;
  tools: ToolsDoorState;
  onPublishChange: () => void;
}) {
  const door = toolsDoor(tools), waits = useWaits();
  const me = useSignedInSqlName();
  const control = (direction: HistoryDirection) => historyControl(history, direction, { me, off, saving, drawing });
  const undo = control("undo"), redo = control("redo");
  const { open, waiting = false, triggerRef, triggerProps, onToggle } = assistant;
  return (
    <>
      <div className={styles.top} data-builder-top>
        <Link className={styles.back} href="/maps" aria-label="Back to Maps">
          <BackIcon />
        </Link>
        <h1 className={styles.title} title={map.name}>
          <span>{map.name}</span>
        </h1>
        <PublishDoor map={map} onChange={onPublishChange} />
      </div>
      <div className={styles.right} data-builder-buttons="right">
        <div className={stack.stageStack}>
          <StageButton
            ref={triggerRef}
            action={doorName(open, waiting)}
            className={waiting ? dot.onStage : undefined}
            icon={<SparkleIcon />}
            data-assistant-door
            data-waiting={waiting || undefined}
            data-active={open || undefined}
            {...triggerProps}
            onClick={onToggle}
          />
          <StageButton
            action={waits && !door.shown ? `Tools: ${waits}` : "Tools"}
            disabled={waits !== null && !door.shown}
            icon={<ToolsIcon />}
            data-tools-control
            data-active={door.shown || undefined}
            aria-pressed={door.shown}
            onClick={door.press}
          />
          <StageButton action={undo.action} {...pressable(undo)} icon={<UndoIcon />} onClick={onUndo} />
          <StageButton action={redo.action} {...pressable(redo)} icon={<RedoIcon />} onClick={onRedo} />
        </div>
      </div>
    </>
  );
}
