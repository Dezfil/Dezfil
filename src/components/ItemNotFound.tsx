import Link from "next/link";
import gallery from "@/components/gallery.module.css";
import { NotFoundPath } from "./shell/NotFoundPath";
import { noLongerAvailable, WAYS_BACK } from "./document-states/no-longer-available";
import styles from "./ItemNotFound.module.css";

const inProject = (noun: string) =>
  `There's no ${noun} at this address, or it's in a project that isn't shared with you. If someone sent you the link, ask them to add you to the project.`;

/** Each kind's words. A missing item and one the person cannot
 * reach read the same, so the page never says whether it exists. */
const KINDS = {
  map: { title: "Map not found", text: inProject("map") },
  workflow: { title: "Workflow not found", text: inProject("workflow") },
  dataset: { title: "Dataset not found", text: inProject("dataset") },
  project: {
    title: "Project not found",
    text: "There's no project at this address, or it isn't shared with you. If someone sent you the link, ask them to add you to it.",
  },
  // Nobody shares a connection, so its page is opened by its owner alone.
  connection: { title: noLongerAvailable("connection"), text: "If you deleted it, the tables you imported from it are still in Data." },
  template: { title: "Template not found", text: "There's no template at this address." },
} as const;

export function ItemNotFound({ kind }: { kind: keyof typeof KINDS }) {
  const { title, text } = KINDS[kind], { back, href } = WAYS_BACK[kind];
  return (
    <div className={styles.card}>
      <NotFoundPath name={title} />
      <h1>{title}</h1>
      <p>{text}</p>
      <Link className={gallery.primary} href={href}>{back}</Link>
    </div>
  );
}
