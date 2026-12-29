"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Button } from "../ui/Button";
import { EyeIcon } from "../ui/icons";
import { previewHistory, type PreviewHistory } from "./preview-history";

/** The way into a map's preview and out of it. */
export interface PreviewDoor {
  open: boolean;
  /** The control that opened it; null where the browser's history did. */
  from: HTMLElement | null;
  show: (from: HTMLElement) => void;
  back: () => void;
}

const Door = createContext<PreviewDoor | null>(null);
export const PreviewDoorProvider = Door.Provider;

export function usePreviewDoor(mapId: string): PreviewDoor {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState<HTMLElement | null>(null);
  const history = useRef<PreviewHistory | null>(null);
  useEffect(() => {
    const kept = history.current = previewHistory({ mapId, show: setOpen });
    return () => { history.current = null; kept.stop(); };
  }, [mapId]);
  const show = useCallback((opener: HTMLElement) => { setFrom(opener); history.current?.open(); }, []);
  const back = useCallback(() => history.current?.close(), []);
  return useMemo(() => ({ open, from, show, back }), [open, from, show, back]);
}

/** Whether the preview is up: what stands open in the builder stays open
 * under it. */
export const usePreviewOpen = (): boolean => useContext(Door)?.open ?? false;

/** [Preview], wherever the publish panel has a place for it; nothing where a
 * panel is drawn without a builder around it. */
export function PreviewButton({ className }: { className?: string }) {
  const door = useContext(Door);
  if (!door) return null;
  return (
    <Button className={className} data-map-preview-open aria-haspopup="dialog" onClick={(event: MouseEvent<HTMLButtonElement>) => door.show(event.currentTarget)}>
      <EyeIcon />
      Preview
    </Button>
  );
}
