import { IconFolder } from "./gallery-icons";
import { projectFact } from "./scope/model";
import gallery from "./gallery.module.css";

/** What the list view's row, a button that is read by its name alone, is
 * described by. */
export const projectTagId = (itemId: string) => `project-of-${itemId}`;

/** What a card's link is described by: it is read by the item's name alone, so
 * a project the reader is not in is read after it, with who still sees it. */
export function describedByTag(item: { id: string; projectId: string | null }, projects: { id: string; name: string }[]): string | undefined {
  return projectFact(item.projectId, projects, "map")?.hint ? projectTagId(item.id) : undefined;
}

/** The passive project fact of a map or a workflow: on a card the folder glyph
 * the page's project filter carries, then the name; in the list view's own
 * column the name alone. Read aloud as one phrase, never a control, never an
 * id. Work in no project says nothing here. One's own work can stay filed in a
 * project one is no longer in: that is said as such, with who still sees it. */
export function ProjectTag({
  itemId,
  projectId,
  projects,
  noun,
  column = false,
}: {
  itemId: string;
  projectId: string | null;
  projects: { id: string; name: string }[];
  noun: "map" | "workflow";
  /** In the list view's Project column, whose heading is the glyph's word. */
  column?: boolean;
}) {
  const fact = projectFact(projectId, projects, noun);
  if (!fact) return null;
  return (
    <span
      id={projectTagId(itemId)}
      className={column ? gallery.projName : gallery.projTag}
      role="img"
      aria-label={fact.said}
      title={column && !fact.hint ? fact.text : undefined}
      data-unreached={fact.hint ? true : undefined}
      data-hint={fact.hint ?? undefined}
      data-hint-always={fact.hint ? "" : undefined}
    >
      {column ? fact.text : (
        <>
          <IconFolder />
          <span className={gallery.projName}>{fact.text}</span>
        </>
      )}
    </span>
  );
}
