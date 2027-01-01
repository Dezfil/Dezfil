import type { OperationDef } from "@/lib/operations/catalog";
import { onPrivateReset, privateStateOpen } from "../../auth/private-state";
import { forgetTyped, keepTyped, thatFit, typedBefore, type TypedPlace } from "../../auth/typed-text";
import type { FaceMark } from "./FaceHeader";
import type { NameDraft } from "./use-output-name";
import type { RunSuccess } from "./SuccessFace";
import { fittingParameters } from "./operation-form";

/**
 * What was filled in a tool and not run to its end.
 *
 * It is kept in the page's memory, for each map and each tool, and not in
 * the panel: however the panel closes, its values are there when it opens
 * again on the same map, with the form that was on screen, and so is a run
 * that goes on or ended meanwhile. A form goes once its tool has made its
 * result, with Start fresh, and with the account. What was changed in it after
 * Run is not in that result, so it stays, as the start of the next one.
 *
 * What was filled in is in the tab as well (typed-text.ts), for a page that is
 * loaded anew. A run is not, nor the recipe it left: nobody hears how it ends,
 * and nothing is run by itself. The form stands there as it was, and says that
 * it was run, for as long as nothing in it is changed.
 */
export interface ToolForm {
  /** Which form it is: what a run says afterwards is about the one that asked. */
  readonly form: symbol;
  readonly params: Record<string, unknown>;
  readonly name: NameDraft;
  /** The layer an input was picked from. */
  readonly pickedLayer: string | null;
  /** It was run as it stands: since this page was loaded, or before, so that
   * nobody heard what came of it. */
  readonly ran?: "here" | "before";
}
interface KeptForm extends ToolForm {
  /** The tool's id. */
  readonly tool: string;
  /** The tool; null in a form from before this page, until the catalog has
   * told of it. */
  readonly operation: OperationDef | null;
  /** The layer the panel was opened from. */
  readonly originLayerId: string | null;
  /** The recipe a run that failed left behind, for the next try to join. */
  readonly recipeId: string | null;
}
export interface FinishedRun { made: RunSuccess; mark?: FaceMark }

/** What the tab keeps of a form, and of all of them on a map. */
type FormInTab = Pick<KeptForm, "tool" | "params" | "name" | "pickedLayer" | "originLayerId"> & { ran: boolean };
interface FormsInTab { last: string | null; forms: FormInTab[] }
const isText = (value: unknown): value is string => typeof value === "string";
const maybeText = (value: unknown): value is string | null => value === null || isText(value);
const isForm = (value: unknown): value is FormInTab => {
  const was = value as Partial<FormInTab> | null;
  return !!was && isText(was.tool) && !!was.params && typeof was.params === "object" && !Array.isArray(was.params)
    && isText(was.name?.text) && typeof was.name.typed === "boolean" && maybeText(was.pickedLayer) && maybeText(was.originLayerId);
};
/** A field that was emptied is kept as that: left out, it had its default again. */
const withEmptied = (params: ToolForm["params"]) => Object.fromEntries(Object.entries(params).map(([name, value]) => [name, value ?? null]));
/** The forms filled in there before this page was loaded. */
function formsBefore(place: TypedPlace | null): FormsInTab {
  const was = (place && typedBefore(place)) as Partial<FormsInTab> | null;
  const forms = Array.isArray(was?.forms) ? was.forms.filter(isForm) : [];
  return { forms, last: forms.some(({ tool }) => tool === was?.last) ? was!.last! : null };
}

/** What a person set in a form. A name nobody typed follows the input. */
const setIn = ({ params, name, pickedLayer }: ToolForm): string => JSON.stringify([params, name.typed ? name.text : null, pickedLayer]);
/** Whether a form stands as it was run before this page was loaded. */
export const ranBefore = (kept: ToolForm | null | undefined, now: ToolForm): boolean => kept?.ran === "before" && setIn(kept) === setIn(now);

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
  private readonly place: TypedPlace | null;

  constructor(mapId: string | null = null) {
    this.place = mapId === null ? null : [mapId, "tools"];
    const { forms, last } = formsBefore(this.place);
    for (const form of forms) this.forms.set(form.tool, { ...form, form: Symbol(form.tool), operation: null, recipeId: null, ran: form.ran ? "before" : undefined });
    this.last = last;
  }
  /** What is filled in is in the tab as it stands. `now`: one of them went,
   * which is not to come back, or is run. */
  private remember(now = false): void {
    if (!this.place) return;
    if (this.forms.size) keepTyped(this.place, this.toKeep, now); else forgetTyped(this.place);
  }
  private toKeep = (): FormsInTab | null => (this.forms.size ? {
    last: this.last, forms: thatFit([...this.forms.values()].map(({ tool, params, name, pickedLayer, originLayerId, ran }) => ({ tool, params: withEmptied(params), name, pickedLayer, originLayerId, ran: !!ran }))),
  } : null);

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
  /** The same for the tool as the catalog has it by now. A form from before
   * this page can be older than an update, which has given the tool other
   * fields: what fits none of them is left out. */
  for(operation: OperationDef): KeptForm | null {
    const kept = this.of(operation.id);
    if (!kept || kept.operation) return kept;
    const fitted = { ...kept, operation, params: fittingParameters(operation, kept.params) };
    this.forms.set(operation.id, fitted);
    return fitted;
  }
  /** Something was typed or picked in a form, or it was run. */
  keep(operation: OperationDef, originLayerId: string | null, form: ToolForm): void {
    if (!privateStateOpen() || form.form === this.gone) return;
    const before = this.forms.get(operation.id);
    const own = before?.form === form.form ? before : null;
    this.forms.set(operation.id, { ...form, tool: operation.id, operation, originLayerId, recipeId: own?.recipeId ?? null, ran: own?.ran && setIn(own) === setIn(form) ? own.ran : undefined });
    const same = this.last === operation.id && before?.params === form.params && before.name === form.name && before.pickedLayer === form.pickedLayer;
    this.last = operation.id;
    // A form says how it stands each time it is drawn.
    if (!same) this.remember();
  }
  /** The panel went back to the list, or on to another tool. */
  leaves(): void { this.last = null; this.remember(); }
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
    if (!kept) return;
    this.forms.set(kept.tool, { ...kept, ran: "here" });
    this.remember(true);
  }
  /** The run ended; with what it made, its form goes, unless it was changed
   * since. Says whether the panel was open to show it. */
  ends(form: symbol, run: FinishedRun | null): boolean {
    if (this.running !== form) return false;
    this.running = null;
    if (!run) return false;
    const kept = this.find(form);
    // The recipe of the run has its one step by now.
    if (kept && setIn(kept) !== this.sent) this.forms.set(kept.tool, { ...kept, recipeId: null });
    else this.drop(form);
    if (!this.show) { this.unseen = run; return false; }
    this.show(run);
    return true;
  }
  drop(form: symbol): void {
    this.gone = form;
    const kept = this.find(form);
    if (!kept) return;
    this.forms.delete(kept.tool);
    if (this.last === kept.tool) this.last = null;
    this.remember(true);
  }
}

const maps = new Map<string, ToolDrafts>();
onPrivateReset(() => maps.clear());

export function toolDrafts(mapId: string): ToolDrafts {
  let drafts = maps.get(mapId);
  if (!drafts) maps.set(mapId, (drafts = new ToolDrafts(mapId)));
  return drafts;
}
