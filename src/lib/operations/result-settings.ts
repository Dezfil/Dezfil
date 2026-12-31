import { metadataDb } from "@/lib/metadata/db";
import { canonical, type RecipeStep } from "@/lib/metadata/recipes";

/**
 * Which results were made with other settings than their step has now.
 *
 * A changed step takes its new settings with the first run that works, and
 * that run can be somebody else's: whoever ran the step before still has the
 * result of the old ones. Every result records the settings it was made with,
 * so the two are compared. The name of the result is none of them.
 */
export function madeWithOtherSettings(steps: readonly RecipeStep[]): Set<string> {
  const recorded = metadataDb().prepare("SELECT source_params AS params FROM data_tables WHERE id = ? AND source = 'operation'");
  return new Set(steps.flatMap((step) => {
    if (!step.outputTableId) return [];
    const row = recorded.get(step.outputTableId) as { params: string | null } | undefined;
    const made = settingsOf(row?.params ?? null);
    return made && made !== settings(step.parameters) ? [step.id] : [];
  }));
}

function settings(parameters: Record<string, unknown>): string {
  return canonical({ ...parameters, name: undefined });
}

function settingsOf(params: string | null): string | null {
  try {
    const { parameters } = JSON.parse(params ?? "{}") as { parameters?: unknown };
    return parameters && typeof parameters === "object" ? settings(parameters as Record<string, unknown>) : null;
  } catch { return null; }
}
