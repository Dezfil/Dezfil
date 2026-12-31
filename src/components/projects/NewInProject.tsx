"use client";

import type { ComponentProps } from "react";
import { Button } from "../ui/Button";
import { ChevronIcon, PlusIcon } from "../ui/icons";
import { Menu, MenuItem } from "../ui/Menu";
import { KindIcon } from "./ProjectPicture";

/** As tall as the buttons beside it in a page's head. */
const HeadButton = (props: ComponentProps<typeof Button>) => <Button size="chrome" {...props} />;

/** What makes something new in a project. */
export interface MakeInProject {
  /** A map is on its way: a second press must not make a second one. */
  busy: boolean;
  onMap: () => void;
  onWorkflow: () => void;
  onData: () => void;
}

/** The rows, of its own menu or of another's. */
export function NewRows({ busy, icons = true, onMap, onWorkflow, onData }: MakeInProject & { icons?: boolean }) {
  return (
    <>
      <MenuItem icon={icons && <KindIcon kind="map" />} disabled={busy} onSelect={onMap}>New map</MenuItem>
      <MenuItem icon={icons && <KindIcon kind="workflow" />} onSelect={onWorkflow}>New workflow</MenuItem>
      <MenuItem icon={icons && <KindIcon kind="dataset" />} onSelect={onData}>Add data</MenuItem>
    </>
  );
}

/** What can be made in a project that holds something already: what an empty
 * one offers in its middle. */
export function NewInProject(make: MakeInProject) {
  return (
    <Menu label="New in this project" trigger={<><PlusIcon /> New <ChevronIcon /></>} triggerAs={HeadButton} busy={make.busy} data-new-in-project>
      <NewRows {...make} />
    </Menu>
  );
}
