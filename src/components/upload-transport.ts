import { ERROR_CATALOGUE } from "@/lib/api/error-catalogue";
import type { DataTable } from "./api";
import { noLongerAvailable } from "./document-states/no-longer-available";
import { NO_LONGER_AVAILABLE, screenWords, unexplainedAnswer } from "./failure-copy";
import type { SkippedMember } from "./skipped-members";
import type { UploadTransport } from "./upload-queue";

/** The real transport: XHR rather than fetch so byte progress is real —
 * multi-GB files deserve an honest progress bar. A network error is
 * reported as lost, never as a refusal: the answer, not the import, is
 * what provably went missing. */
export const xhrTransport: UploadTransport = (file, handlers, context) => {
  const form = new FormData();
  form.append("file", file);
  const xhr = new XMLHttpRequest();
  // The batch-captured import context: the documented upload road's
  // project parameter files every created table.
  xhr.open(
    "POST",
    context.projectId === null
      ? "/api/tables"
      : `/api/tables?project=${encodeURIComponent(context.projectId)}`,
  );
  // The pages' own fetch says so with every request; this is none. The server
  // refuses a file under a session of somebody else.
  if (context.accountId !== null) xhr.setRequestHeader("x-dezfil-account", context.accountId);
  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) handlers.progress(e.loaded / e.total);
  };
  xhr.onerror = () => handlers.lost();
  // A proxy's own "busy" handed no file on, so nothing can have been
  // imported. Any other answer without the app's words leaves that open.
  const unexplained = () => {
    if (xhr.status === 429 || xhr.status === 503) handlers.refused(unexplainedAnswer(xhr.status));
    else handlers.lost();
  };
  xhr.onload = () => {
    try {
      const body = JSON.parse(xhr.responseText);
      if (xhr.status >= 400) {
        if (typeof body?.error?.code === "string" && Object.hasOwn(ERROR_CATALOGUE, body.error.code) && typeof body.error.message === "string") {
          // What an upload names, and the server may not find, is its project.
          const words = screenWords(body.error.message);
          handlers.refused(words === NO_LONGER_AVAILABLE ? `${noLongerAvailable("project")}.` : words);
        } else unexplained();
      } else {
        // Container formats answer with every table they created; each
        // file's answer bubbles as it lands.
        const answer = body as DataTable & {
          tables?: DataTable[];
          skipped?: SkippedMember[];
        };
        handlers.imported(answer.tables ?? [answer], answer.skipped ?? []);
      }
    } catch {
      unexplained();
    }
  };
  xhr.send(form);
};
