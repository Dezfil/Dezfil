"use client";

import type { ComponentProps } from "react";
import { Button } from "../ui/Button";
import { ChevronIcon, PlusIcon } from "../ui/icons";
import { Menu, MenuItem } from "../ui/Menu";
import { KindIcon } from "./ProjectPicture";

/** As tall as the buttons beside it in a page's head. */
const HeadButton = (props: ComponentProps<typeof Button>) => <Button size="chrome" {...props} />;

/** What can be made in a project that holds something already: what an empty
 * one offers in its middle. */
export function NewInProject({ busy, onMap, onWorkflow, onData }: {
  /** A map is on its way: a second press must not make a second one. */
  busy: boolean;
  onMap: () => void;
  onWorkflow: () => void;
  onData: () => void;
}) {
  return (
    <Menu label="New in this project" trigger={<><PlusIcon /> New <ChevronIcon /></>} triggerAs={HeadButton} busy={busy} data-new-in-project>
      <MenuItem icon={<KindIcon kind="map" />} onSelect={onMap}>New map</MenuItem>
      <MenuItem icon={<KindIcon kind="workflow" />} onSelect={onWorkflow}>New workflow</MenuItem>
      <MenuItem icon={<KindIcon kind="dataset" />} onSelect={onData}>Add data</MenuItem>
    </Menu>
  );
}
