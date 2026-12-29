"use client";

import { StandingCard } from "../document-states/StandingCard";
import { EyeIcon } from "../ui/icons";
import { StateChip } from "../ui/StateCard";
import { useTemplateCanvas } from "./template-canvas";
import { useRunsOffered } from "./view-only";
import { useWorkflowFacts } from "./workflow-facts";

function Workflow() {
  const { id, owner, ownerDeactivated } = useWorkflowFacts();
  const runs = useRunsOffered();
  return <StandingCard noun="workflow" id={id} owner={owner} ownerDeactivated={ownerDeactivated} still={runs ? "You can still run it." : ""} />;
}

/** What a canvas that cannot be edited says of itself. A template's page has
 * its own way to a copy. */
export function StandingState() {
  return useTemplateCanvas() ? <StateChip icon={<EyeIcon />} data-standing="view-only">View only</StateChip> : <Workflow />;
}
