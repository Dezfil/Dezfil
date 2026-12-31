import { callPath, type AssistantRevisions } from "./edit-revisions";
import { ApiError, type ErrorCode } from "@/lib/api/errors";
import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import type { ConfirmationWords } from "@/lib/api/operation-metadata";
import type { ToolDef } from "@/lib/tools/tools";
import { executeTool } from "@/lib/tools/execute";
import type { ToolCall } from "./provider";
import { valuesAt, type ResolvedConfirmation } from "./action-metadata";
import { recordedArguments } from "./recorded-arguments";
import { givesAddress, shownAddress } from "./given-address";
import type { AssistantContext } from "./context";
import { runQuestion, type PlannedStep } from "./run-question";
import { subjectName, type BareName } from "./subject-name";
import { endingsOf, removalQuestion, type Ending } from "./removal-question";
import { SubjectNotThere } from "./subject-not-there";

interface ConfirmationDeps { context?: AssistantContext; revisions?: AssistantRevisions; baseUrl: string; fetchImpl?: typeof fetch; signal?: AbortSignal }
/** The recipe API owns membership. Bind its current ordered plan, never model-supplied membership. */
export async function prepareConfirmation(tool: ToolDef, call: ToolCall, deps: ConfirmationDeps): Promise<{ words: ResolvedConfirmation; subject?: unknown; bareNames?: BareName[]; runPlanRevision?: string; endings?: (Ending & { name: string })[] } | undefined> {
  const get = (path: string) => (deps.fetchImpl ?? fetch)(deps.baseUrl.replace(/\/$/, "") + path, { signal: deps.signal });
  if (tool.confirmWhen === "when_removing") {
    const endings = await endingsOf(tool, call.args, get);
    return endings.length ? await removalQuestion(tool, call.args, endings, get) : undefined;
  }
  let required = tool.confirm || (tool.confirmWhen === "when_address" && givesAddress(tool, call.args));
  let runPlanRevision: string | undefined;
  let planned: PlannedStep[] | undefined;
  if (tool.confirmWhen === "when_wide" && call.args.plan !== true) {
    const probe = await executeTool(tool, { ...call.args, plan: true }, deps.baseUrl, deps.fetchImpl, undefined, deps.signal);
    if (probe.status === 404) throw new SubjectNotThere(tool, call.args.fromStepId !== undefined);
    const body = probe.body as { editRevision?: string; plan?: { wide?: unknown; members?: unknown; steps?: unknown; refusal?: { message?: unknown } | null } } | null;
    const plan = body?.plan;
    if (!probe.ok || typeof body?.editRevision !== "string" || typeof plan?.wide !== "boolean" || !Array.isArray(plan.members) || !plan.members.every((id) => typeof id === "string" && id.length > 0)) {
      throw new ApiError("assistant_plan_unavailable", ERROR_CATALOGUE.assistant_plan_unavailable, 409);
    }
    // Nobody is asked to approve a run that cannot start: the reason is the answer.
    if (typeof plan.refusal?.message === "string") throw new ApiError("no_step_can_run", plan.refusal.message, 409);
    runPlanRevision = body.editRevision;
    deps.revisions?.observe(callPath(tool, call.args), probe.body);
    // The run is the one the question describes: these steps, and of them
    // only those that can run now.
    planned = Array.isArray(plan.steps) ? plan.steps as PlannedStep[] : undefined;
    call.args = { ...call.args, members: [...plan.members], ...(planned ? { stopped: planned.filter((step) => !step.runs).map((step) => step.stepId) } : {}) };
    required = plan.wide;
  }
  if (!required) return undefined;
  const words = tool.confirmation;
  if (!words) throw new Error(`Missing confirmation declaration for ${tool.name}`);
  const identity = String(call.args[words.subject.argument] ?? "");
  // The words are a record of the call: an address in them reads as scheme and host.
  const shown = String(recordedArguments(call.args, tool)[words.subject.argument] ?? "");
  let name: string | undefined;
  let read: unknown;
  let refused: ApiError | undefined;
  let gone = false;
  /** Its name, where no other thing can have the same. */
  let only: string | undefined;
  // One pass over the declared words: what a call gives is never read as a
  // placeholder of its own. An address that cannot be shown refuses here.
  const wordsWith = (filled: Record<string, string>, saved?: unknown): ResolvedConfirmation => {
    if (tool.effects.givenAddress) {
      const { address, host, completes } = shownAddress(tool, call.args, saved);
      if (completes) call.args = { ...call.args, ...completes };
      filled = { ...filled, address, host };
    }
    const render = (text: string) => text.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, (whole, key: string) => Object.hasOwn(filled, key) ? filled[key] : whole);
    // A run's own plan says more than the words declared for every run.
    return { target: render(words.target), button: words.button, consequence: planned ? runQuestion(planned, saved) : render(words.consequence) };
  };
  if (words.subject.path === null) return { runPlanRevision, words: wordsWith({ target: shown }) };
  const pathOf = (path: string) => path.replace(/\{([^}]+)\}/g, (_, key: string) => encodeURIComponent(String(call.args[key] ?? "")));
  const pathname = pathOf(words.subject.path);
  try {
    const response = await get(pathname);
    if (response.ok) {
      let subject: unknown = await response.json();
      if (words.subject.collection !== undefined) {
        const collection = valuesAt(subject, words.subject.collection)[0], key = words.subject.identity ?? "id";
        subject = Array.isArray(collection) ? collection.find((item) => valuesAt(item, key)[0] === identity) : undefined;
        // A name can be written in more than one way, so only an empty answer
        // says that nothing has it; an id has one spelling.
        gone = subject === undefined && Array.isArray(collection) && (key === "id" || collection.length === 0);
      }
      const resolved = valuesAt(subject, words.subject.name)[0];
      if (typeof resolved === "string" && resolved) name = resolved;
      read = subject;
    } else {
      refused = await readRefusal(response);
      gone = response.status === 404;
    }
    // The list may know the thing by one of its addresses alone. It is gone
    // only when it has none of those the action takes.
    if (gone && words.subject.otherwise !== undefined) {
      gone = false;
      const other = await get(pathOf(words.subject.otherwise));
      refused = other.ok ? undefined : await readRefusal(other);
      gone = other.status === 404;
      if (other.ok) read = await other.json();
      const called = valuesAt(read, words.subject.name)[0];
      if (typeof called === "string" && called) only = called;
    }
  } catch { /* Identity remains exact if the optional display name cannot be read. */ }
  // Nobody is asked about a thing that is not there. A read that says more
  // than that ends the turn in its own words.
  if (gone) throw refused && refused.code !== "not_found" ? refused : new SubjectNotThere(tool);
  const { text: target, bare } = only !== undefined ? { text: only, bare: [] } : name && name !== identity
    ? await subjectName(words.subject, { id: shown, name, path: pathname, read }, deps.context?.page === "builder" ? deps.context.mapId : null, async (path) => {
      try { const response = await get(path); return response.ok ? await response.json() : undefined; }
      catch { return undefined; }
    })
    : { text: shown, bare: [] };
  const fill = words.subject.binds || words.subject.facts ? bindSubject(words.subject, call, read, refused) : {};
  return { runPlanRevision, words: wordsWith({ ...fill, target }, read ?? null), subject: read, bareNames: bare };
}

/** The subject read's own refusal, when it answered one. */
async function readRefusal(response: Response): Promise<ApiError | undefined> {
  try {
    const body = await response.json() as { error?: { code?: unknown; message?: unknown } } | null;
    const { code, message } = body?.error ?? {};
    if (typeof code === "string" && Object.hasOwn(ERROR_CATALOGUE, code) && typeof message === "string") {
      return new ApiError(code as ErrorCode, message, response.status);
    }
  } catch { /* Not a coded refusal. */ }
  return undefined;
}

/** Complete the argument the confirmation binds from the subject read, and
 * read the facts its words name. A call that leaves the bound argument out
 * waits only once the read gave it: what the words name is what runs. */
function bindSubject(subject: ConfirmationWords["subject"], call: ToolCall, read: unknown, refused: ApiError | undefined): Record<string, string> {
  const fill: Record<string, string> = {};
  let describes = read !== undefined;
  if (subject.binds) {
    const { argument, path } = subject.binds;
    const value = read === undefined ? undefined : valuesAt(read, path)[0];
    if (call.args[argument] === undefined) {
      if (value === undefined || value === null) {
        if (!refused && read !== undefined && subject.binds.absent) {
          const code = subject.binds.absent;
          throw new ApiError(code, ERROR_CATALOGUE[code], 409);
        }
        throw refused ?? new ApiError("internal", "What this call acts on could not be read, so nothing was asked or started.", 502);
      }
      call.args = { ...call.args, [argument]: value };
    } else {
      describes = describes && value === call.args[argument];
    }
    fill[argument] = String(call.args[argument]);
  }
  for (const [key, fact] of Object.entries(subject.facts ?? {})) {
    const of = fact.of === undefined || !subject.binds || valuesAt(read, fact.of)[0] === call.args[subject.binds.argument];
    const value = describes && of ? valuesAt(read, fact.path)[0] : undefined;
    fill[key] = value === undefined || value === null ? fact.fallback
      : fact.bytes && typeof value === "number" ? byteSize(value) : String(value);
  }
  return fill;
}

function byteSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const kb = n / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return mb < 10 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
  const gb = mb / 1024;
  return gb < 10 ? `${gb.toFixed(1)} GB` : `${Math.round(gb)} GB`;
}
