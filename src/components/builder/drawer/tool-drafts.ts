import type { OperationDef } from "@/lib/operations/catalog";
import { onPrivateReset, privateStateOpen } from "../../auth/private-state";
import type { FaceMark } from "./FaceHeader";
import type { NameDraft } from "./use-output-name";
import type { RunSuccess } from "./SuccessFace";

/**
 * What was filled in a tool and not run to its end.
 *
 * It is kept in the page's memory, for each map and each tool, and not in
 * the panel: however the panel closes, its values are there when it opens
 * again on the same map, with the form that was on screen, and so is a run
 * that goes on or ended meanwhile. A form goes once its tool has made its
 * result, with Start fresh, and with the account. What was changed in it after
 * Run is not in that result, so it stays, as the start of the next one.
 */
export interface ToolForm {
  /** Which form it is: what a run says afterwards is about the one that asked. */
  readonly form: symbol;
  readonly params: Record<string, unknown>;
  readonly name: NameDraft;
  /** The layer an input was picked from. */
  readonly pickedLayer: string | null;
}
interface KeptForm extends ToolForm {
  readonly operation: OperationDef;
  /** The layer the panel was opened from. */
  readonly originLayerId: string | null;
  /** The recipe a run that failed left behind, for the next try to join. */
  readonly recipeId: string | null;
}
export interface FinishedRun { made: RunSuccess; mark?: FaceMark }

/** What a person set in a form. A name nobody typed follows the input. */
const setIn = ({ params, name, pickedLayer }: ToolForm): string => JSON.stringify([params, name.typed ? name.text : null, pickedLayer]);

export class ToolDrafts {
  private forms = new Map<string, KeptForm>();
  /** The tool whose form was on screen last. */
  private last: string | null = null;
  /** The form that asked for the run that goes on. */
  private running: symbol | null = null;
  /** That form as it was sent. */
  private sent: string | null = null;
  /** The form that went last. The page draws it once more on its way out, and
   * what it says of itself then is not kept. */
  private gone: symbol | null = null;
  /** A run that ended while the panel was closed. */
  private unseen: FinishedRun | null = null;
  /** Shows the end of a run, while the panel is open. */
  private show: ((run: FinishedRun) => void) | null = null;

  /** The panel opens on what `resume` gave it; the returned function closes it. */
  opens(show: (run: FinishedRun) => void, seen: FinishedRun | null = null): () => void {
    const late = this.unseen;
    this.unseen = null;
    this.show = show;
    if (late && late !== seen) show(late);
    return () => { if (this.show === show) this.show = null; };
  }
  /** What the panel opens on: the end of a run nobody saw, the form that was
   * on screen, or null for the list of tools. */
  resume(): { finished: FinishedRun } | { form: KeptForm } | null {
    if (this.unseen) return { finished: this.unseen };
    const form = this.last === null ? undefined : this.forms.get(this.last);
    return form ? { form } : null;
  }
  /** The form kept for a tool. */
  of(tool: string): KeptForm | null { return this.forms.get(tool) ?? null; }
  /** Something was typed or picked in a form, or it was run. */
  keep(operation: OperationDef, originLayerId: string | null, form: ToolForm): void {
    if (!privateStateOpen() || form.form === this.gone) return;
    const before = this.forms.get(operation.id);
    this.forms.set(operation.id, { ...form, operation, originLayerId, recipeId: before?.form === form.form ? before.recipeId : null });
    this.last = operation.id;
  }
  /** The panel went back to the list, or on to another tool. */
  leaves(): void { this.last = null; }
  /** The recipe a form's run goes into: its alone, since it holds one step. */
  bind(form: symbol, recipeId: string): void {
    for (const [tool, kept] of this.forms) {
      if (kept.form === form) this.forms.set(tool, { ...kept, recipeId });
      else if (kept.recipeId === recipeId) this.forms.set(tool, { ...kept, recipeId: null });
    }
  }
  private find(form: symbol): KeptForm | undefined { return [...this.forms.values()].find((kept) => kept.form === form); }

  begins(form: symbol): void {
    const kept = this.find(form);
    this.running = form; this.sent = kept ? setIn(kept) : null; this.unseen = null;
  }
  /** The run ended; with what it made, its form goes, unless it was changed
   * since. Says whether the panel was open to show it. */
  ends(form: symbol, run: FinishedRun | null): boolean {
    if (this.running !== form) return false;
    this.running = null;
    if (!run) return false;
    const kept = this.find(form);
    // The recipe of the run has its one step by now.
    if (kept && setIn(kept) !== this.sent) this.forms.set(kept.operation.id, { ...kept, recipeId: null });
    else this.drop(form);
    if (!this.show) { this.unseen = run; return false; }
    this.show(run);
    return true;
  }
  drop(form: symbol): void {
    this.gone = form;
    const kept = this.find(form);
    if (!kept) return;
    this.forms.delete(kept.operation.id);
    if (this.last === kept.operation.id) this.last = null;
  }
}

const maps = new Map<string, ToolDrafts>();
onPrivateReset(() => maps.clear());

export function toolDrafts(mapId: string): ToolDrafts {
  let drafts = maps.get(mapId);
  if (!drafts) maps.set(mapId, (drafts = new ToolDrafts()));
  return drafts;
}
