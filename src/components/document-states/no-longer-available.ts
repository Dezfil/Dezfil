import { kindWord } from "@/lib/kind-word";

/**
 * What is said of a thing that is not there for this person: deleted, or no
 * longer shared with them. The server answers both the same, so no sentence
 * says which, and each comes with a way back instead of another try.
 */
export const WAYS_BACK = {
  map: { back: "Go to Maps", href: "/maps" },
  workflow: { back: "Go to Workflows", href: "/workflows" },
  dataset: { back: "Go to Data", href: "/data" },
  project: { back: "Go to Projects", href: "/projects" },
  connection: { back: "Go to Connections", href: "/connections" },
  template: { back: "Go to Templates", href: "/templates" },
} as const;

export const noLongerAvailable = (kind: Exclude<keyof typeof WAYS_BACK, "template">) => `This ${kindWord(kind)} is no longer available`;
